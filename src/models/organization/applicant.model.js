const { and, asc, desc, eq, inArray, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlExperienceLevels } = require('../../schema/wl-experience-levels')
const { wlTalentSkills } = require('../../schema/wl-talent-skills')
const { wlProjects } = require('../../schema/wl-projects')
const { wlProjectApplications } = require('../../schema/wl-project-applications')
const { wlApplicationStatusHistory } = require('../../schema/wl-application-status-history')
const { wlRejectReasons } = require('../../schema/wl-reject-reasons')
const { wlProjectRounds } = require('../../schema/wl-project-rounds')
const { wlApplicationRounds } = require('../../schema/wl-application-rounds')
const { createNotifications } = require('../notification.model')

const applicantName = sql`TRIM(CONCAT(${wlCustomers.firstName}, ' ', ${wlCustomers.lastName}))`
const applicantAge = sql`TIMESTAMPDIFF(YEAR, ${wlCustomers.dateOfBirth}, CURDATE())`

// The talent's latest portfolio row (skills and experience level are saved there)
// (table names written out: Drizzle leaves columns unqualified inside subqueries)
const latestPortfolio = sql`${wlPortfolio.portfolioId} = (
    SELECT MAX(latest_portfolio.portfolio_id) FROM wl_portfolio AS latest_portfolio
    WHERE latest_portfolio.customer_id = wl_customers.customer_id
)`

// The organization's project (for the screen title and the access check)
const findProject = async (projectId, customerId) => {
    const [project] = await db
        .select({ projectId: wlProjects.projectId, projectName: wlProjects.projectName, status: wlProjects.status })
        .from(wlProjects)
        .where(and(eq(wlProjects.projectId, projectId), eq(wlProjects.customerId, customerId)))
        .limit(1)

    return project || null
}

// Applications the organization sees: submitted (not a draft) and free or paid (not waiting for the fee payment)
const submittedApplication = sql`(${wlProjectApplications.status} <> 'draft' AND ${wlProjectApplications.paymentStatus} <> 'pending')`

// Which applications: one project ({ projectId }) or every project of the organization ({ organizationId },
// optionally narrowed to one projectId)
const scopeConditions = ({ projectId, organizationId }) => [
    projectId ? eq(wlProjectApplications.projectId, projectId) : undefined,
    organizationId ? eq(wlProjects.customerId, organizationId) : undefined,
    submittedApplication,
]

// filters: search, categoryId, skillId, minAge, maxAge, state, city, status (the applicant) and
// projectType, auditionMonth { from, to }, deadlineDays, freeOnly (the project)
const filterConditions = (scope, filters) => [
    ...scopeConditions(scope),
    filters.status ? eq(wlProjectApplications.status, filters.status) : undefined,
    filters.search ? sql`${applicantName} LIKE ${`%${filters.search.replace(/[\\%_]/g, '\\$&')}%`}` : undefined,
    filters.categoryId ? sql`FIND_IN_SET(${filters.categoryId}, ${wlPortfolio.skillCatId})` : undefined,
    filters.skillId ? sql`FIND_IN_SET(${filters.skillId}, ${wlPortfolio.skillId})` : undefined,
    filters.minAge ? sql`${applicantAge} >= ${filters.minAge}` : undefined,
    filters.maxAge ? sql`${applicantAge} <= ${filters.maxAge}` : undefined,
    filters.state ? eq(wlCustomers.state, filters.state) : undefined,
    filters.city ? eq(wlCustomers.city, filters.city) : undefined,
    filters.projectType ? eq(wlProjects.locationType, filters.projectType) : undefined,
    filters.auditionMonth
        ? sql`EXISTS (SELECT 1 FROM wl_project_rounds AS month_round WHERE month_round.project_id = wl_projects.project_id
            AND month_round.round_date >= ${filters.auditionMonth.from} AND month_round.round_date < ${filters.auditionMonth.to})`
        : undefined,
    // Application deadline in the next N days
    filters.deadlineDays
        ? sql`${wlProjects.applicationDeadline} >= NOW() AND ${wlProjects.applicationDeadline} <= NOW() + INTERVAL ${filters.deadlineDays} DAY`
        : undefined,
    filters.freeOnly ? sql`COALESCE(${wlProjects.isPaid}, '0') = '0'` : undefined,
]

const SORT_ORDER = {
    // Highest score first; not yet scored at the end
    score: [sql`${wlProjectApplications.score} IS NULL`, desc(wlProjectApplications.score), asc(wlProjectApplications.appliedAt)],
    newest: [desc(wlProjectApplications.appliedAt), desc(wlProjectApplications.applicationId)],
}

const applicantsQuery = (fields) => db
    .select(fields)
    .from(wlProjectApplications)
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
    .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
    .leftJoin(wlPortfolio, and(eq(wlPortfolio.customerId, wlCustomers.customerId), latestPortfolio))
    .leftJoin(wlExperienceLevels, sql`${wlExperienceLevels.experienceId} = ${wlPortfolio.experience}`)

// One page of applicants matching the filters, plus how many match
// scope: a project id (one project's Applicants screen) or { organizationId, projectId } (all the organization's projects)
const listApplicants = async (scope, filters, { sort, limit, offset }) => {
    const where = and(...filterConditions(typeof scope === 'object' ? scope : { projectId: scope }, filters))
    const [rows, [{ total }]] = await Promise.all([
        applicantsQuery({
            applicationId: wlProjectApplications.applicationId,
            projectId: wlProjects.projectId,
            projectName: wlProjects.projectName,
            customerId: wlCustomers.customerId,
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            profileImage: wlCustomers.profileImage,
            gender: wlCustomers.gender,
            age: sql`${applicantAge}`.mapWith((value) => (value === null ? null : Number(value))),
            city: wlCustomers.city,
            state: wlCustomers.state,
            skillIds: wlPortfolio.skillId,
            experienceLabel: wlExperienceLevels.experienceLabel,
            experienceYears: wlExperienceLevels.minYears,
            status: wlProjectApplications.status,
            score: wlProjectApplications.score,
            paymentStatus: wlProjectApplications.paymentStatus,
            appliedAt: wlProjectApplications.appliedAt,
        })
            .where(where)
            .orderBy(...SORT_ORDER[sort])
            .limit(limit)
            .offset(offset),
        applicantsQuery({ total: sql`COUNT(*)`.mapWith(Number) }).where(where),
    ])
    return { rows, total }
}

// Applicants by status (header "Applicants · 318" and the Status filter); scope: a project id or { organizationId, projectId }
const countByStatus = async (scope) => {
    const [counts] = await db
        .select({
            total: sql`COUNT(*)`.mapWith(Number),
            applied: sql`COALESCE(SUM(${wlProjectApplications.status} = 'applied'), 0)`.mapWith(Number),
            shortlisted: sql`COALESCE(SUM(${wlProjectApplications.status} = 'shortlisted'), 0)`.mapWith(Number),
            rejected: sql`COALESCE(SUM(${wlProjectApplications.status} = 'rejected'), 0)`.mapWith(Number),
            selected: sql`COALESCE(SUM(${wlProjectApplications.status} = 'selected'), 0)`.mapWith(Number),
        })
        .from(wlProjectApplications)
        .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
        .where(and(...scopeConditions(typeof scope === 'object' ? scope : { projectId: scope })))

    return counts
}

// States the applicants are from (options for the Location filter); scope: a project id or { organizationId }
const findApplicantStates = async (scope) => {
    const rows = await db
        .selectDistinct({ state: wlCustomers.state })
        .from(wlProjectApplications)
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
        .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
        .where(and(
            ...scopeConditions(typeof scope === 'object' ? scope : { projectId: scope }),
            sql`${wlCustomers.state} IS NOT NULL AND ${wlCustomers.state} <> ''`,
        ))
        .orderBy(asc(wlCustomers.state))

    return rows.map((row) => row.state)
}

// skillId -> skill name
const findSkillNames = async (skillIds) => {
    if (!skillIds.length) return new Map()
    const rows = await db
        .select({ skillId: wlTalentSkills.skillId, skillName: wlTalentSkills.skillName })
        .from(wlTalentSkills)
        .where(sql`${wlTalentSkills.skillId} IN ${skillIds}`)

    return new Map(rows.map((row) => [row.skillId, row.skillName]))
}

const findApplication = async (applicationId, projectId) => {
    const [application] = await db
        .select({ applicationId: wlProjectApplications.applicationId, status: wlProjectApplications.status })
        .from(wlProjectApplications)
        .where(and(
            eq(wlProjectApplications.applicationId, applicationId),
            eq(wlProjectApplications.projectId, projectId),
            submittedApplication,
        ))
        .limit(1)

    return application || null
}

// All applicants screen: the organization's projects that have applicants (options for the Project filter)
const listOrganizationProjects = (organizationId) => db
    .selectDistinct({ projectId: wlProjects.projectId, projectName: wlProjects.projectName })
    .from(wlProjects)
    .innerJoin(wlProjectApplications, eq(wlProjectApplications.projectId, wlProjects.projectId))
    .where(and(eq(wlProjects.customerId, organizationId), submittedApplication))
    .orderBy(asc(wlProjects.projectName))

// Months ("2026-11") with an audition round in the organization's projects (options for the Audition Date filter)
const findAuditionMonths = async (organizationId) => {
    const rows = await db
        .selectDistinct({ month: sql`DATE_FORMAT(${wlProjectRounds.roundDate}, '%Y-%m')`.mapWith(String) })
        .from(wlProjectRounds)
        .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectRounds.projectId))
        .where(and(eq(wlProjects.customerId, organizationId), sql`${wlProjectRounds.roundDate} IS NOT NULL`))
        .orderBy(sql`1`)
    return rows.map((row) => row.month)
}

// ---------- Applicant detail ----------

// One applicant of the organization's project: the talent's profile and the application, or null
const findApplicantDetail = async (applicationId, projectId) => {
    const [row] = await applicantsQuery({
        applicationId: wlProjectApplications.applicationId,
        projectId: wlProjects.projectId,
        projectName: wlProjects.projectName,
        customerId: wlCustomers.customerId,
        firstName: wlCustomers.firstName,
        lastName: wlCustomers.lastName,
        profileImage: wlCustomers.profileImage,
        biography: wlCustomers.biography,
        gender: wlCustomers.gender,
        age: sql`${applicantAge}`.mapWith((value) => (value === null ? null : Number(value))),
        city: wlCustomers.city,
        state: wlCustomers.state,
        isVerified: sql`COALESCE(${wlCustomers.verificationStatus} = 'verified', 0)`.mapWith((value) => Number(value) === 1),
        categoryIds: wlPortfolio.skillCatId,
        skillIds: wlPortfolio.skillId,
        experienceLabel: wlExperienceLevels.experienceLabel,
        experienceYears: wlExperienceLevels.minYears,
        status: wlProjectApplications.status,
        score: wlProjectApplications.score,
        resultPosition: wlProjectApplications.resultPosition,
        paymentStatus: wlProjectApplications.paymentStatus,
        appliedAt: wlProjectApplications.appliedAt,
        fullName: wlProjectApplications.fullName,
        applicationCategoryId: wlProjectApplications.categoryId,
        applicationAge: wlProjectApplications.age,
        location: wlProjectApplications.location,
        phone: wlProjectApplications.phone,
        email: wlProjectApplications.email,
        youtubeLink: wlProjectApplications.youtubeLink,
        rejectNote: wlProjectApplications.rejectNote,
        rejectReason: sql`(SELECT reject_reason.reason_name FROM wl_reject_reasons AS reject_reason
            WHERE reject_reason.reason_id = wl_project_applications.reject_reason_id)`,
    })
        .where(and(eq(wlProjectApplications.applicationId, applicationId), ...scopeConditions({ projectId })))
        .limit(1)
    return row || null
}

// The project's audition rounds with this applicant's round (null when not moved to that round yet)
const listApplicantRounds = async (applicationId, projectId) => {
    const [rounds, results] = await Promise.all([
        db.select({
            roundNumber: wlProjectRounds.roundNumber,
            roundName: wlProjectRounds.roundName,
            roundDate: wlProjectRounds.roundDate,
            mode: wlProjectRounds.mode,
        })
            .from(wlProjectRounds)
            .where(eq(wlProjectRounds.projectId, projectId))
            .orderBy(asc(wlProjectRounds.roundNumber)),
        db.select({
            roundNumber: wlApplicationRounds.roundNumber,
            status: wlApplicationRounds.status,
            score: wlApplicationRounds.score,
            remarks: wlApplicationRounds.remarks,
        })
            .from(wlApplicationRounds)
            .where(eq(wlApplicationRounds.applicationId, applicationId)),
    ])
    return rounds.map((round) => ({ ...round, result: results.find((item) => item.roundNumber === round.roundNumber) ?? null }))
}

// ---------- Publish results ----------

// The project's results announcement date (and its edit window) for the organization's project, or null
const findResultsProject = async (projectId, customerId) => {
    const [project] = await db
        .select({
            projectId: wlProjects.projectId,
            projectName: wlProjects.projectName,
            status: wlProjects.status,
            resultsAnnouncedAt: wlProjects.resultsAnnouncedAt,
            // Results can be changed for 24 hours after publishing
            editableUntil: sql`DATE_ADD(${wlProjects.resultsAnnouncedAt}, INTERVAL 24 HOUR)`.mapWith(String),
            isEditable: sql`(${wlProjects.resultsAnnouncedAt} IS NULL OR NOW() < DATE_ADD(${wlProjects.resultsAnnouncedAt}, INTERVAL 24 HOUR))`
                .mapWith((value) => Number(value) === 1),
        })
        .from(wlProjects)
        .where(and(eq(wlProjects.projectId, projectId), eq(wlProjects.customerId, customerId)))
        .limit(1)
    return project || null
}

// Results screen: winner and runner-up (photo, score), the selected applicants (first faces), counts
const resultPerson = {
    applicationId: wlProjectApplications.applicationId,
    customerId: wlCustomers.customerId,
    name: applicantName,
    profileImage: wlCustomers.profileImage,
    score: wlProjectApplications.score,
}
const SELECTED_FACES = 5

const findResultsSummary = async (projectId) => {
    const people = (condition, limit) => db
        .select(resultPerson)
        .from(wlProjectApplications)
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
        .where(and(eq(wlProjectApplications.projectId, projectId), submittedApplication, condition))
        .orderBy(sql`${wlProjectApplications.score} IS NULL`, desc(wlProjectApplications.score), asc(wlProjectApplications.applicationId))
        .limit(limit)
    const [[winner], [runnerUp], selectedPeople, [counts]] = await Promise.all([
        people(eq(wlProjectApplications.resultPosition, 'winner'), 1),
        people(eq(wlProjectApplications.resultPosition, 'runner_up'), 1),
        people(eq(wlProjectApplications.status, 'selected'), SELECTED_FACES),
        db.select({
            participants: sql`COUNT(*)`.mapWith(Number),
            selected: sql`COALESCE(SUM(${wlProjectApplications.status} = 'selected'), 0)`.mapWith(Number),
            shortlisted: sql`COALESCE(SUM(${wlProjectApplications.status} = 'shortlisted'), 0)`.mapWith(Number),
        })
            .from(wlProjectApplications)
            .where(and(eq(wlProjectApplications.projectId, projectId), submittedApplication)),
    ])
    return {
        winner: winner || null,
        runnerUp: runnerUp || null,
        selectedPeople,
        selected: counts.selected,
        shortlisted: counts.shortlisted,
        participants: counts.participants,
    }
}

// Applicants who can be picked in the results (shortlisted or selected), best score first
const RESULT_STATUSES = ['shortlisted', 'selected']
const listResultCandidates = (projectId) => db
    .select({ ...resultPerson, status: wlProjectApplications.status, position: wlProjectApplications.resultPosition })
    .from(wlProjectApplications)
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
    .where(and(eq(wlProjectApplications.projectId, projectId), submittedApplication, inArray(wlProjectApplications.status, RESULT_STATUSES)))
    .orderBy(sql`${wlProjectApplications.score} IS NULL`, desc(wlProjectApplications.score), asc(wlProjectApplications.applicationId))

// Result notification of each participant
const RESULT_NOTIFICATIONS = {
    winner: ["Congratulations! You're the Winner", 'You won. See the results.'],
    runner_up: ["Congratulations! You're the Runner Up", 'You are the runner up. See the results.'],
    selected: ["Congratulations! You've Been Selected", 'You have been selected. See the results.'],
    not_selected: ['Results announced', 'Results are out. Thank you for performing.'],
}

// Sends every participant their result notification; returns how many were notified
const notifyResults = async (tx, projectId) => {
    const [project] = await tx.select({ projectName: wlProjects.projectName }).from(wlProjects).where(eq(wlProjects.projectId, projectId))
    const participants = await tx
        .select({ customerId: wlProjectApplications.customerId, status: wlProjectApplications.status, position: wlProjectApplications.resultPosition })
        .from(wlProjectApplications)
        .where(and(eq(wlProjectApplications.projectId, projectId), submittedApplication))

    await createNotifications(participants.map((participant) => {
        const key = participant.position ?? (participant.status === 'selected' ? 'selected' : 'not_selected')
        const [title, message] = RESULT_NOTIFICATIONS[key]
        return {
            customerId: participant.customerId,
            type: 'result',
            title,
            message: `${project.projectName} · ${message}`,
            referenceType: 'project',
            referenceId: projectId,
        }
    }), tx)
    return participants.length
}

// Publishes the results (results_announced_at = now) and, when notify is on, notifies every participant; all or nothing.
// False when the results were already published or the project is a draft.
const publishResults = async (projectId, customerId, notify = true) => db.transaction(async (tx) => {
    const [result] = await tx
        .update(wlProjects)
        .set({ resultsAnnouncedAt: sql`NOW()` })
        .where(and(
            eq(wlProjects.projectId, projectId),
            eq(wlProjects.customerId, customerId),
            sql`${wlProjects.resultsAnnouncedAt} IS NULL`,
            sql`${wlProjects.status} <> 'draft'`,
        ))
    if (result.affectedRows === 0) return false
    if (notify) await notifyResults(tx, projectId)
    return true
})

// "Notify" button: sends the result notifications again (e.g. after editing, or published without notifying)
const resendResultNotifications = (projectId) => db.transaction((tx) => notifyResults(tx, projectId))

// Saves the results picked on the Results screen, all or nothing:
//   winner / runner-up -> result_position (and selected); everyone else loses their position
//   selectedIds (when given) -> exactly these (plus winner and runner-up) are selected; earlier selected ones go back to shortlisted
const updateResults = (projectId, { winnerId, runnerUpId, selectedIds }) => db.transaction(async (tx) => {
    const rows = await tx
        .select({ applicationId: wlProjectApplications.applicationId, status: wlProjectApplications.status })
        .from(wlProjectApplications)
        .where(and(eq(wlProjectApplications.projectId, projectId), submittedApplication, inArray(wlProjectApplications.status, RESULT_STATUSES)))
        .for('update')

    const currentSelected = rows.filter((row) => row.status === 'selected').map((row) => row.applicationId)
    const picked = new Set([...(selectedIds ?? currentSelected), winnerId, runnerUpId].filter(Boolean))
    const toSelect = rows.filter((row) => picked.has(row.applicationId) && row.status !== 'selected').map((row) => row.applicationId)
    const toShortlist = rows.filter((row) => !picked.has(row.applicationId) && row.status === 'selected').map((row) => row.applicationId)

    if (toSelect.length) {
        await tx.update(wlProjectApplications).set({ status: 'selected', updatedAt: sql`NOW()` })
            .where(inArray(wlProjectApplications.applicationId, toSelect))
    }
    if (toShortlist.length) {
        await tx.update(wlProjectApplications).set({ status: 'shortlisted', updatedAt: sql`NOW()` })
            .where(inArray(wlProjectApplications.applicationId, toShortlist))
    }
    const history = [
        ...toSelect.map((applicationId) => ({ applicationId, status: 'selected', createdAt: sql`NOW()` })),
        ...toShortlist.map((applicationId) => ({ applicationId, status: 'shortlisted', createdAt: sql`NOW()` })),
    ]
    if (history.length) await tx.insert(wlApplicationStatusHistory).values(history)

    await tx.update(wlProjectApplications).set({ resultPosition: null })
        .where(and(eq(wlProjectApplications.projectId, projectId), sql`${wlProjectApplications.resultPosition} IS NOT NULL`))
    if (winnerId) await tx.update(wlProjectApplications).set({ resultPosition: 'winner' }).where(eq(wlProjectApplications.applicationId, winnerId))
    if (runnerUpId) await tx.update(wlProjectApplications).set({ resultPosition: 'runner_up' }).where(eq(wlProjectApplications.applicationId, runnerUpId))
})

// Reject screen: active reasons in screen order
const listRejectReasons = () => db
    .select({ reasonId: wlRejectReasons.reasonId, reasonName: wlRejectReasons.reasonName })
    .from(wlRejectReasons)
    .where(eq(wlRejectReasons.status, '1'))
    .orderBy(asc(wlRejectReasons.sortOrder), asc(wlRejectReasons.reasonId))

// One active reason, or null
const findRejectReason = async (reasonId) => {
    const [reason] = await db
        .select({ reasonId: wlRejectReasons.reasonId, reasonName: wlRejectReasons.reasonName })
        .from(wlRejectReasons)
        .where(and(eq(wlRejectReasons.reasonId, reasonId), eq(wlRejectReasons.status, '1')))
        .limit(1)
    return reason || null
}

// Reject screen header: the applicant, the project and the applicant's latest round (null when none yet)
const findRejectApplicant = async (applicationId, projectId) => {
    const [applicant] = await db
        .select({
            applicationId: wlProjectApplications.applicationId,
            status: wlProjectApplications.status,
            name: applicantName,
            profileImage: wlCustomers.profileImage,
            projectName: wlProjects.projectName,
            // (table name written out: Drizzle leaves columns unqualified inside subqueries)
            roundNumber: sql`(SELECT MAX(application_round.round_number) FROM wl_application_rounds AS application_round
                WHERE application_round.application_id = wl_project_applications.application_id)`.mapWith((value) => (value === null ? null : Number(value))),
        })
        .from(wlProjectApplications)
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
        .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
        .where(and(
            eq(wlProjectApplications.applicationId, applicationId),
            eq(wlProjectApplications.projectId, projectId),
            submittedApplication,
        ))
        .limit(1)
    return applicant || null
}

// Talent notification of a status change (none when moved back to applied)
const STATUS_NOTIFICATIONS = {
    shortlisted: ['You have been shortlisted', 'Check your application for the next round details.'],
    rejected: ['Application update', 'Your application was not selected this time. Keep applying!'],
}

// Also saves the change in the status history (dates on the talent's Application Status timeline) and notifies the talent.
// rejection { reasonId, reasonName, note }: saved on a rejected application (and told to the talent); other statuses clear it
const updateApplicationStatus = async (applicationId, projectId, status, rejection = null) => db.transaction(async (tx) => {
    const isRejected = status === 'rejected'
    const [result] = await tx
        .update(wlProjectApplications)
        .set({
            status,
            rejectReasonId: isRejected ? rejection?.reasonId ?? null : null,
            rejectNote: isRejected ? rejection?.note ?? null : null,
            updatedAt: sql`NOW()`,
        })
        .where(and(eq(wlProjectApplications.applicationId, applicationId), eq(wlProjectApplications.projectId, projectId)))
    if (result.affectedRows === 0) return

    await tx.insert(wlApplicationStatusHistory).values({ applicationId, status, createdAt: sql`NOW()` })
    if (!STATUS_NOTIFICATIONS[status]) return
    const [application] = await tx
        .select({ customerId: wlProjectApplications.customerId, projectName: wlProjects.projectName })
        .from(wlProjectApplications)
        .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
        .where(eq(wlProjectApplications.applicationId, applicationId))
        .limit(1)
    const [title, defaultMessage] = STATUS_NOTIFICATIONS[status]
    const message = isRejected && rejection?.reasonName ? `Your application was not selected. Reason: ${rejection.reasonName}` : defaultMessage
    await createNotifications([{
        customerId: application.customerId,
        type: 'application',
        title,
        message: `${application.projectName} · ${message}`,
        referenceType: 'application',
        referenceId: applicationId,
    }], tx)
})

module.exports = {
    findProject,
    listApplicants,
    countByStatus,
    findApplicantStates,
    findSkillNames,
    findApplication,
    updateApplicationStatus,
    listOrganizationProjects,
    findAuditionMonths,
    findApplicantDetail,
    listApplicantRounds,
    findResultsProject,
    findResultsSummary,
    publishResults,
    listResultCandidates,
    resendResultNotifications,
    updateResults,
    listRejectReasons,
    findRejectReason,
    findRejectApplicant,
}
