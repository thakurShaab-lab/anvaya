const { and, asc, eq, inArray, isNull, ne, or, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlJudges } = require('../../schema/wl-judges')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlRoundJudges } = require('../../schema/wl-round-judges')
const { wlProjects } = require('../../schema/wl-projects')
const { wlProjectRounds } = require('../../schema/wl-project-rounds')
const { wlProjectApplications } = require('../../schema/wl-project-applications')
const { wlApplicationRounds } = require('../../schema/wl-application-rounds')
const { wlApplicationStatusHistory } = require('../../schema/wl-application-status-history')
const { wlTalentCategories } = require('../../schema/wl-talent-categories')
const { createNotifications } = require('../notification.model')

// A project can have up to 10 audition rounds (same as the Create Project rounds step)
const MAX_ROUNDS = 10
// Applicants who can still be scheduled for a round
const OPEN_STATUSES = ['applied', 'under_review', 'shortlisted']

// ---------- Rounds ----------

// "Round 2 · Performance"; a name that already says the round ("Round 2 – Performance") is used as it is
const roundTitle = (round) => (/^round\s*\d+/i.test(round.roundName) ? round.roundName : `Round ${round.roundNumber} · ${round.roundName}`)

// One round of the organization's project, or null
const findRound = async (projectId, customerId, roundNumber) => {
    const [round] = await db
        .select({
            roundId: wlProjectRounds.roundId,
            projectId: wlProjectRounds.projectId,
            projectName: wlProjects.projectName,
            projectStatus: wlProjects.status,
            roundNumber: wlProjectRounds.roundNumber,
            roundName: wlProjectRounds.roundName,
            roundType: wlProjectRounds.roundType,
            roundDate: wlProjectRounds.roundDate,
            startTime: wlProjectRounds.startTime,
            slots: wlProjectRounds.slots,
        })
        .from(wlProjectRounds)
        .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectRounds.projectId))
        .where(and(
            eq(wlProjectRounds.projectId, projectId),
            eq(wlProjects.customerId, customerId),
            eq(wlProjectRounds.roundNumber, roundNumber),
        ))
        .limit(1)
    return round || null
}

// How many applicants are scheduled for / took the round (Max Participants check)
const countRoundParticipants = async (projectId, roundNumber) => {
    const [row] = await db
        .select({ total: sql`COUNT(*)`.mapWith(Number) })
        .from(wlApplicationRounds)
        .innerJoin(wlProjectApplications, eq(wlProjectApplications.applicationId, wlApplicationRounds.applicationId))
        .where(and(eq(wlProjectApplications.projectId, projectId), eq(wlApplicationRounds.roundNumber, roundNumber)))
    return row.total
}

// New Audition Round: added after the project's last round, with its judges; all or nothing.
// Returns { roundNumber }, { notFound }, { closed } or { tooMany }
const createRound = async (projectId, customerId, round, judgeIds) => db.transaction(async (tx) => {
    const [project] = await tx
        .select({ status: wlProjects.status })
        .from(wlProjects)
        .where(and(eq(wlProjects.projectId, projectId), eq(wlProjects.customerId, customerId)))
        .for('update')
    if (!project) return { notFound: true }
    if (project.status === 'closed') return { closed: true }

    const [{ last }] = await tx
        .select({ last: sql`COALESCE(MAX(${wlProjectRounds.roundNumber}), 0)`.mapWith(Number) })
        .from(wlProjectRounds)
        .where(eq(wlProjectRounds.projectId, projectId))
    if (last >= MAX_ROUNDS) return { tooMany: true }

    const roundNumber = last + 1
    const [inserted] = await tx.insert(wlProjectRounds).values({
        ...round,
        projectId,
        roundNumber,
        judges: judgeIds.length || 1,
        createdAt: sql`NOW()`,
    })
    if (judgeIds.length) {
        await tx.insert(wlRoundJudges).values(judgeIds.map((judgeId) => ({ roundId: inserted.insertId, judgeId, createdAt: sql`NOW()` })))
    }
    return { roundNumber }
})

// ---------- Judges ----------

const judgeColumns = {
    judgeId: wlJudges.judgeId,
    ownerCustomerId: wlJudges.ownerCustomerId,
    judgeName: wlJudges.judgeName,
    email: wlJudges.email,
    photo: wlJudges.photo,
    categoryId: wlJudges.categoryId,
    expertise: wlJudges.expertise,
    experienceYears: wlJudges.experienceYears,
    designation: wlJudges.designation,
    isVerified: wlJudges.isVerified,
    joinStatus: wlJudges.joinStatus,
}

// Judges the organization may use: its own panel, platform judges (no owner), and judges it has used in a round
const usedByOrganization = (organizationId) => sql`${wlJudges.judgeId} IN (
    SELECT used_judge.judge_id FROM wl_round_judges AS used_judge
    INNER JOIN wl_project_rounds AS used_round ON used_round.round_id = used_judge.round_id
    INNER JOIN wl_projects AS used_project ON used_project.project_id = used_round.project_id
    WHERE used_project.customer_id = ${organizationId})`
const ownPanel = (organizationId) => or(eq(wlJudges.ownerCustomerId, organizationId), usedByOrganization(organizationId))
const available = (organizationId) => and(
    eq(wlJudges.status, '1'),
    or(isNull(wlJudges.ownerCustomerId), eq(wlJudges.ownerCustomerId, organizationId), usedByOrganization(organizationId)),
)

// Add judges tabs: panel (the organization's judges), verified (verified experts), invited (invites not joined yet)
const TAB_CONDITIONS = {
    panel: (organizationId) => and(eq(wlJudges.status, '1'), ownPanel(organizationId)),
    verified: (organizationId) => and(available(organizationId), eq(wlJudges.isVerified, '1')),
    invited: (organizationId) => and(eq(wlJudges.status, '1'), eq(wlJudges.ownerCustomerId, organizationId), eq(wlJudges.joinStatus, '2')),
}

const searchCondition = (search) => {
    if (!search) return undefined
    const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`
    return sql`(${wlJudges.judgeName} LIKE ${like} OR ${wlJudges.expertise} LIKE ${like} OR ${wlJudges.email} LIKE ${like})`
}

// One tab of judges (verified first, then by name), how many judges each tab has, and the round's assigned judges
const listJudges = async (organizationId, { tab, search, roundId }) => {
    const searchWhere = searchCondition(search)
    const tabCount = (key) => db
        .select({ total: sql`COUNT(*)`.mapWith(Number) })
        .from(wlJudges)
        .where(and(TAB_CONDITIONS[key](organizationId), searchWhere))
        .then(([row]) => row.total)

    const [rows, panel, verified, invited, assigned] = await Promise.all([
        db.select(judgeColumns)
            .from(wlJudges)
            .where(and(TAB_CONDITIONS[tab](organizationId), searchWhere))
            .orderBy(sql`${wlJudges.isVerified} = '1' DESC`, asc(wlJudges.judgeName))
            .limit(200),
        tabCount('panel'),
        tabCount('verified'),
        tabCount('invited'),
        roundId ? listRoundJudges(roundId) : [],
    ])
    return { rows, counts: { panel, verified, invited }, assigned }
}

// The round's judges (Judge Assignment chips)
const listRoundJudges = (roundId) => db
    .select(judgeColumns)
    .from(wlRoundJudges)
    .innerJoin(wlJudges, eq(wlJudges.judgeId, wlRoundJudges.judgeId))
    .where(eq(wlRoundJudges.roundId, roundId))
    .orderBy(asc(wlRoundJudges.createdAt), asc(wlJudges.judgeName))

// The ids of judgeIds the organization may assign
const findAvailableJudgeIds = async (organizationId, judgeIds) => {
    if (!judgeIds.length) return []
    const rows = await db
        .select({ judgeId: wlJudges.judgeId })
        .from(wlJudges)
        .where(and(inArray(wlJudges.judgeId, judgeIds), available(organizationId)))
    return rows.map((row) => row.judgeId)
}

const findJudgeByEmail = async (email) => {
    const [judge] = await db.select({ ...judgeColumns, status: wlJudges.status }).from(wlJudges).where(eq(wlJudges.email, email)).limit(1)
    return judge || null
}

// Invite judge by email: a new judge on the organization's panel, invited (pending) until they join
const inviteJudge = async (organizationId, judge) => {
    const [inserted] = await db.insert(wlJudges).values({
        ...judge,
        ownerCustomerId: organizationId,
        isVerified: '0',
        joinStatus: '2',
        status: '1',
        createdAt: sql`NOW()`,
    })
    const [row] = await db.select(judgeColumns).from(wlJudges).where(eq(wlJudges.judgeId, inserted.insertId))
    return row
}

// Add judges: the round's judges become judgeIds (checked ones added, unchecked ones removed); judges = how many
const setRoundJudges = async (roundId, judgeIds) => db.transaction(async (tx) => {
    await tx.delete(wlRoundJudges).where(and(
        eq(wlRoundJudges.roundId, roundId),
        judgeIds.length ? sql`${wlRoundJudges.judgeId} NOT IN (${sql.join(judgeIds.map((judgeId) => sql`${judgeId}`), sql`, `)})` : undefined,
    ))
    if (judgeIds.length) {
        await tx.insert(wlRoundJudges).ignore().values(judgeIds.map((judgeId) => ({ roundId, judgeId, createdAt: sql`NOW()` })))
        await tx.update(wlProjectRounds).set({ judges: judgeIds.length }).where(eq(wlProjectRounds.roundId, roundId))
    }
})

// Adds one judge to the round (invite from the Add judges sheet)
const addRoundJudge = (roundId, judgeId) => db.transaction(async (tx) => {
    await tx.insert(wlRoundJudges).ignore().values({ roundId, judgeId, createdAt: sql`NOW()` })
    const [{ total }] = await tx.select({ total: sql`COUNT(*)`.mapWith(Number) }).from(wlRoundJudges).where(eq(wlRoundJudges.roundId, roundId))
    await tx.update(wlProjectRounds).set({ judges: total }).where(eq(wlProjectRounds.roundId, roundId))
})

// ---------- Schedule Audition ----------

// Audition slots are 20 minutes apart, from the round's start time (10:00 when it has none)
const SLOT_MINUTES = 20
const DEFAULT_START = '10:00:00'
const addMinutes = (timeValue, minutes) => {
    const [hours, mins] = String(timeValue).split(':').map(Number)
    const total = Math.min(hours * 60 + mins + minutes, 23 * 60 + 59)
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}:00`
}

// The next free slot of the round: after its latest slot, or its start time
const nextSlotTime = async (tx, projectId, round) => {
    const [{ latest }] = await tx
        .select({ latest: sql`MAX(${wlApplicationRounds.slotTime})`.mapWith((value) => (value === null ? null : String(value))) })
        .from(wlApplicationRounds)
        .innerJoin(wlProjectApplications, eq(wlProjectApplications.applicationId, wlApplicationRounds.applicationId))
        .where(and(eq(wlProjectApplications.projectId, projectId), eq(wlApplicationRounds.roundNumber, round.roundNumber)))
    return latest ? addMinutes(latest, SLOT_MINUTES) : String(round.startTime ?? DEFAULT_START).slice(0, 8)
}

// Schedules the applications for the round: their earlier scheduled round is completed, they become shortlisted
// (if not yet), and each talent is notified; all or nothing.
// Returns { scheduled, alreadyScheduled }, { notOpen: [ids] } (not found / rejected / selected) or { full, placesLeft }
const scheduleApplicants = async ({ projectId, round, applicationIds }) => db.transaction(async (tx) => {
    const applications = await tx
        .select({
            applicationId: wlProjectApplications.applicationId,
            customerId: wlProjectApplications.customerId,
            status: wlProjectApplications.status,
        })
        .from(wlProjectApplications)
        .where(and(
            eq(wlProjectApplications.projectId, projectId),
            inArray(wlProjectApplications.applicationId, applicationIds),
            inArray(wlProjectApplications.status, OPEN_STATUSES),
            sql`${wlProjectApplications.paymentStatus} <> 'pending'`,
        ))
        .for('update')
    const found = applications.map((item) => item.applicationId)
    const notOpen = applicationIds.filter((id) => !found.includes(id))
    if (notOpen.length) return { notOpen }

    // Already in this round: nothing to do for them
    const existing = await tx
        .select({ applicationId: wlApplicationRounds.applicationId })
        .from(wlApplicationRounds)
        .where(and(inArray(wlApplicationRounds.applicationId, applicationIds), eq(wlApplicationRounds.roundNumber, round.roundNumber)))
    const alreadyIds = existing.map((item) => item.applicationId)
    const toSchedule = applications.filter((item) => !alreadyIds.includes(item.applicationId))

    if (round.slots && toSchedule.length) {
        const [{ taken }] = await tx
            .select({ taken: sql`COUNT(*)`.mapWith(Number) })
            .from(wlApplicationRounds)
            .innerJoin(wlProjectApplications, eq(wlProjectApplications.applicationId, wlApplicationRounds.applicationId))
            .where(and(eq(wlProjectApplications.projectId, projectId), eq(wlApplicationRounds.roundNumber, round.roundNumber)))
        if (taken + toSchedule.length > round.slots) return { full: true, placesLeft: Math.max(0, round.slots - taken) }
    }

    let slotTime = toSchedule.length ? await nextSlotTime(tx, projectId, round) : null
    for (const application of toSchedule) {
        // Their earlier scheduled round is done
        await tx.update(wlApplicationRounds)
            .set({ status: 'completed', updatedAt: sql`NOW()` })
            .where(and(
                eq(wlApplicationRounds.applicationId, application.applicationId),
                sql`${wlApplicationRounds.roundNumber} < ${round.roundNumber}`,
                eq(wlApplicationRounds.status, 'scheduled'),
            ))
        // Each applicant gets the next slot; they are told now, so the invitation counts as sent
        await tx.insert(wlApplicationRounds).values({
            applicationId: application.applicationId,
            roundNumber: round.roundNumber,
            slotTime,
            status: 'scheduled',
            inviteStatus: 'notified',
            notifiedAt: sql`NOW()`,
            createdAt: sql`NOW()`,
        })
        slotTime = addMinutes(slotTime, SLOT_MINUTES)
        if (application.status !== 'shortlisted') {
            await tx.update(wlProjectApplications)
                .set({ status: 'shortlisted', rejectReasonId: null, rejectNote: null, updatedAt: sql`NOW()` })
                .where(eq(wlProjectApplications.applicationId, application.applicationId))
            await tx.insert(wlApplicationStatusHistory).values({ applicationId: application.applicationId, status: 'shortlisted', createdAt: sql`NOW()` })
        }
    }

    await createNotifications(toSchedule.map((application) => ({
        customerId: application.customerId,
        type: 'audition',
        title: `Audition scheduled · Round ${round.roundNumber}`,
        message: `${round.projectName} · ${roundTitle(round)} is scheduled. Check your audition details.`,
        referenceType: 'application',
        referenceId: application.applicationId,
    })), tx)

    return { scheduled: toSchedule.map((item) => item.applicationId), alreadyScheduled: alreadyIds }
})

// ---------- Audition calendar ----------

// The date a slot is on: its own date, or the round date
const slotDate = sql`COALESCE(${wlApplicationRounds.slotDate}, ${wlProjectRounds.roundDate})`

const slotJoin = (columns) => db
    .select(columns)
    .from(wlApplicationRounds)
    .innerJoin(wlProjectApplications, eq(wlProjectApplications.applicationId, wlApplicationRounds.applicationId))
    .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
    .innerJoin(wlProjectRounds, and(
        eq(wlProjectRounds.projectId, wlProjectApplications.projectId),
        eq(wlProjectRounds.roundNumber, wlApplicationRounds.roundNumber),
    ))

// Slots of the organization's projects (not rejected applicants), optionally one project
const slotScope = (organizationId, projectId) => and(
    eq(wlProjects.customerId, organizationId),
    projectId ? eq(wlProjects.projectId, projectId) : undefined,
    ne(wlProjectApplications.status, 'rejected'),
)

// Days from..to (YYYY-MM-DD) that have auditions: a scheduled applicant, or a round of the organization's projects
const listAuditionDates = async (organizationId, { from, to, projectId }) => {
    const [slotDays, roundDays] = await Promise.all([
        slotJoin({ day: sql`${slotDate}`.mapWith(String) })
            .where(and(slotScope(organizationId, projectId), sql`${slotDate} BETWEEN ${from} AND ${to}`))
            .groupBy(sql`1`),
        db.selectDistinct({ day: sql`${wlProjectRounds.roundDate}`.mapWith(String) })
            .from(wlProjectRounds)
            .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectRounds.projectId))
            .where(and(
                eq(wlProjects.customerId, organizationId),
                projectId ? eq(wlProjects.projectId, projectId) : undefined,
                ne(wlProjects.status, 'draft'),
                sql`${wlProjectRounds.roundDate} BETWEEN ${from} AND ${to}`,
            )),
    ])
    return [...new Set([...slotDays, ...roundDays].map((row) => String(row.day).slice(0, 10)))].sort()
}

// Every slot from..to, by date, round and time
const listSlots = (organizationId, { from, to, projectId }) => slotJoin({
    day: sql`${slotDate}`.mapWith((value) => String(value).slice(0, 10)),
    slotTime: wlApplicationRounds.slotTime,
    projectId: wlProjects.projectId,
    projectName: wlProjects.projectName,
    roundNumber: wlProjectRounds.roundNumber,
    roundName: wlProjectRounds.roundName,
    roundDate: wlProjectRounds.roundDate,
    slots: wlProjectRounds.slots,
    mode: wlProjectRounds.mode,
    applicationId: wlProjectApplications.applicationId,
    customerId: wlCustomers.customerId,
    firstName: wlCustomers.firstName,
    lastName: wlCustomers.lastName,
    profileImage: wlCustomers.profileImage,
    roundStatus: wlApplicationRounds.status,
    inviteStatus: wlApplicationRounds.inviteStatus,
    rescheduleNote: wlApplicationRounds.rescheduleNote,
})
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
    .where(and(slotScope(organizationId, projectId), sql`${slotDate} BETWEEN ${from} AND ${to}`))
    .orderBy(sql`1`, asc(wlProjects.projectId), asc(wlProjectRounds.roundNumber), sql`${wlApplicationRounds.slotTime} IS NULL`,
        asc(wlApplicationRounds.slotTime), asc(wlApplicationRounds.applicationRoundId))

// One applicant's slot in a round of the organization's project (for reschedule / notify), or null
const findSlot = async (organizationId, { projectId, roundNumber, applicationId }) => {
    const [slot] = await slotJoin({
        applicationRoundId: wlApplicationRounds.applicationRoundId,
        applicationId: wlProjectApplications.applicationId,
        customerId: wlProjectApplications.customerId,
        applicationStatus: wlProjectApplications.status,
        projectId: wlProjects.projectId,
        projectName: wlProjects.projectName,
        roundNumber: wlProjectRounds.roundNumber,
        roundName: wlProjectRounds.roundName,
        day: sql`${slotDate}`.mapWith((value) => String(value).slice(0, 10)),
        slotTime: wlApplicationRounds.slotTime,
        roundStatus: wlApplicationRounds.status,
        inviteStatus: wlApplicationRounds.inviteStatus,
        rescheduleNote: wlApplicationRounds.rescheduleNote,
        roundStartTime: wlProjectRounds.startTime,
        firstName: wlCustomers.firstName,
        lastName: wlCustomers.lastName,
        profileImage: wlCustomers.profileImage,
    })
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
        .where(and(
            eq(wlProjects.customerId, organizationId),
            eq(wlProjects.projectId, projectId),
            eq(wlApplicationRounds.roundNumber, roundNumber),
            eq(wlProjectApplications.applicationId, applicationId),
        ))
        .limit(1)
    return slot || null
}

// Times ("10:40:00") other applicants of the round already have on each of the days
const listBookedTimes = async (slot, days) => {
    const rows = await slotJoin({
        day: sql`${slotDate}`.mapWith((value) => String(value).slice(0, 10)),
        slotTime: wlApplicationRounds.slotTime,
    })
        .where(and(
            eq(wlProjects.projectId, slot.projectId),
            eq(wlApplicationRounds.roundNumber, slot.roundNumber),
            ne(wlApplicationRounds.applicationRoundId, slot.applicationRoundId),
            ne(wlProjectApplications.status, 'rejected'),
            sql`${wlApplicationRounds.slotTime} IS NOT NULL`,
            sql`${slotDate} IN (${sql.join(days.map((day) => sql`${day}`), sql`, `)})`,
        ))
    return rows.map((row) => ({ day: row.day, time: String(row.slotTime).slice(0, 8) }))
}

// Another applicant already has this time in the round on that day
const isSlotTaken = async (slot, day, slotTime) => {
    const [row] = await slotJoin({ applicationRoundId: wlApplicationRounds.applicationRoundId })
        .where(and(
            eq(wlProjects.projectId, slot.projectId),
            eq(wlApplicationRounds.roundNumber, slot.roundNumber),
            ne(wlApplicationRounds.applicationRoundId, slot.applicationRoundId),
            ne(wlProjectApplications.status, 'rejected'),
            sql`${slotDate} = ${day}`,
            eq(wlApplicationRounds.slotTime, slotTime),
        ))
        .limit(1)
    return Boolean(row)
}

// Saves the slot change (or only the "notified" state) and notifies the talent, all or nothing
const updateSlot = (slot, values, notification) => db.transaction(async (tx) => {
    await tx.update(wlApplicationRounds)
        .set({ ...values, inviteStatus: values.inviteStatus ?? 'notified', notifiedAt: sql`NOW()`, updatedAt: sql`NOW()` })
        .where(eq(wlApplicationRounds.applicationRoundId, slot.applicationRoundId))
    await createNotifications([{
        customerId: slot.customerId,
        type: 'audition',
        ...notification,
        referenceType: 'application',
        referenceId: slot.applicationId,
    }], tx)
})

// Talent's answer to the invitation: confirmed, or reschedule requested (with a note)
const saveSlotResponse = async (applicationRoundId, inviteStatus, note) => {
    await db.update(wlApplicationRounds)
        .set({ inviteStatus, rescheduleNote: inviteStatus === 'reschedule_requested' ? note : null, respondedAt: sql`NOW()`, updatedAt: sql`NOW()` })
        .where(eq(wlApplicationRounds.applicationRoundId, applicationRoundId))
}

// The talent's slot in a round of their application (for the response), or null
const findMySlot = async (customerId, applicationId, roundNumber) => {
    const [slot] = await slotJoin({
        applicationRoundId: wlApplicationRounds.applicationRoundId,
        roundNumber: wlProjectRounds.roundNumber,
        roundName: wlProjectRounds.roundName,
        projectName: wlProjects.projectName,
        day: sql`${slotDate}`.mapWith((value) => String(value).slice(0, 10)),
        slotTime: wlApplicationRounds.slotTime,
        roundStatus: wlApplicationRounds.status,
        inviteStatus: wlApplicationRounds.inviteStatus,
        rescheduleNote: wlApplicationRounds.rescheduleNote,
        applicationStatus: wlProjectApplications.status,
    })
        .where(and(
            eq(wlProjectApplications.customerId, customerId),
            eq(wlProjectApplications.applicationId, applicationId),
            eq(wlApplicationRounds.roundNumber, roundNumber),
        ))
        .limit(1)
    return slot || null
}

// ---------- Evaluation ----------

// Evaluation screen: every applicant of one round, in slot order ("4 / 12"), with their scores.
// Only applications the organization can see (submitted, fee not pending).
const listRoundEvaluations = (projectId, roundNumber) => db
    .select({
        applicationRoundId: wlApplicationRounds.applicationRoundId,
        applicationId: wlApplicationRounds.applicationId,
        customerId: wlProjectApplications.customerId,
        firstName: wlCustomers.firstName,
        lastName: wlCustomers.lastName,
        profileImage: wlCustomers.profileImage,
        categoryName: wlTalentCategories.categoryName,
        slotDate,
        slotTime: wlApplicationRounds.slotTime,
        status: wlApplicationRounds.status,
        score: wlApplicationRounds.score,
        skillScore: wlApplicationRounds.skillScore,
        performanceScore: wlApplicationRounds.performanceScore,
        presentationScore: wlApplicationRounds.presentationScore,
        creativityScore: wlApplicationRounds.creativityScore,
        remarks: wlApplicationRounds.remarks,
        evaluatedAt: wlApplicationRounds.evaluatedAt,
    })
    .from(wlApplicationRounds)
    .innerJoin(wlProjectApplications, eq(wlProjectApplications.applicationId, wlApplicationRounds.applicationId))
    .innerJoin(wlProjectRounds, and(
        eq(wlProjectRounds.projectId, wlProjectApplications.projectId),
        eq(wlProjectRounds.roundNumber, wlApplicationRounds.roundNumber),
    ))
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
    .leftJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlProjectApplications.categoryId))
    .where(and(
        eq(wlProjectApplications.projectId, projectId),
        eq(wlApplicationRounds.roundNumber, roundNumber),
        sql`${wlProjectApplications.status} <> 'draft' AND ${wlProjectApplications.paymentStatus} <> 'pending'`,
    ))
    .orderBy(slotDate, sql`${wlApplicationRounds.slotTime} IS NULL`, asc(wlApplicationRounds.slotTime), asc(wlApplicationRounds.applicationRoundId))

// Saves one applicant's evaluation (round status -> completed) and sets the application's score to the
// average of its evaluated rounds (the score the applicant lists sort by); all or nothing
const saveEvaluation = (applicationRoundId, applicationId, scores) => db.transaction(async (tx) => {
    await tx.update(wlApplicationRounds)
        .set({ ...scores, status: 'completed', evaluatedAt: sql`NOW()`, updatedAt: sql`NOW()` })
        .where(eq(wlApplicationRounds.applicationRoundId, applicationRoundId))
    await tx.update(wlProjectApplications)
        .set({
            score: sql`(SELECT ROUND(AVG(evaluated.score), 1) FROM wl_application_rounds AS evaluated
                WHERE evaluated.application_id = ${applicationId} AND evaluated.evaluated_at IS NOT NULL)`,
            updatedAt: sql`NOW()`,
        })
        .where(eq(wlProjectApplications.applicationId, applicationId))
})

module.exports = {
    listRoundEvaluations,
    saveEvaluation,
    MAX_ROUNDS,
    SLOT_MINUTES,
    listAuditionDates,
    listSlots,
    findSlot,
    isSlotTaken,
    listBookedTimes,
    addMinutes,
    DEFAULT_START,
    updateSlot,
    saveSlotResponse,
    findMySlot,
    roundTitle,
    findRound,
    countRoundParticipants,
    createRound,
    listJudges,
    listRoundJudges,
    findAvailableJudgeIds,
    findJudgeByEmail,
    inviteJudge,
    setRoundJudges,
    addRoundJudge,
    scheduleApplicants,
}
