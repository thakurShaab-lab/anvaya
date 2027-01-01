const { z } = require('zod')
const logger = require('../../utils/logger')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError, findOrganization } = require('./project.controller')
const applicantModel = require('../../models/organization/applicant.model')
const roundModel = require('../../models/organization/round.model')

const { id, integer, text, optionalText, choice, withDefault, dateField, baseFields } = fields
const optional = (schema) => z.preprocess((value) => (value === '' || value === null ? undefined : value), schema.optional())

// Judge photos: <UPLOAD_DIR>/judges
const JUDGE_PHOTO_DIR = 'judges'
const JUDGE_TABS = [
    { value: 'panel', label: 'Your panel' },
    { value: 'verified', label: 'Verified experts' },
    { value: 'invited', label: 'Invited' },
]
const MAX_JUDGES = 20

// ---------- Request fields ----------

// A list of ids: [1, 2], "[1,2]", "1,2" or repeated form keys
const idList = (label, max) => z.preprocess(
    (value) => {
        if (value === undefined || value === null || value === '') return []
        if (Array.isArray(value)) return value
        const textValue = String(value).trim()
        if (textValue.startsWith('[')) {
            try {
                return JSON.parse(textValue)
            } catch {
                return textValue
            }
        }
        return textValue.split(',').map((item) => item.trim()).filter(Boolean)
    },
    z.array(id(label), { error: `${label}s must be a list` })
        .max(max, `You can send up to ${max} ${label.toLowerCase()}s`)
        .transform((ids) => [...new Set(ids)])
)

// "11:00", "11:00 AM", "9:30 pm" -> "11:00:00"
const timeField = (label) => z.string({ error: `${label} is required` }).trim()
    .transform((value, ctx) => {
        const match = value.match(/^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?\s*(am|pm)?$/i)
        let hours = match ? Number(match[1]) : NaN
        const meridiem = match?.[3]?.toLowerCase()
        if (meridiem) {
            if (hours < 1 || hours > 12) hours = NaN
            else hours = (hours % 12) + (meridiem === 'pm' ? 12 : 0)
        }
        if (!match || Number.isNaN(hours) || hours > 23) {
            ctx.addIssue({ code: 'custom', message: `${label} must be like 11:00 AM or 14:30` })
            return z.NEVER
        }
        return `${String(hours).padStart(2, '0')}:${match[2]}:00`
    })

const roundFields = { ...baseFields, project_id: id('Project ID'), round_number: integer('Round number', 1, roundModel.MAX_ROUNDS) }

// Add judges sheet: tab, search; project_id + round_number (optional) mark the round's judges as selected
const judgesSchema = z.strictObject({
    ...baseFields,
    project_id: optional(id('Project ID')),
    round_number: optional(integer('Round number', 1, roundModel.MAX_ROUNDS)),
    tab: withDefault('panel', choice('Tab', JUDGE_TABS.map((tab) => tab.value))),
    search: optionalText('Search', 100),
}).refine((data) => Boolean(data.project_id) === Boolean(data.round_number), {
    path: ['round_number'], message: 'Send project_id and round_number together',
})

// "Add 3 Judges": the checked judges become the round's judges
const roundJudgesSchema = z.strictObject({
    ...roundFields,
    judge_ids: idList('Judge ID', MAX_JUDGES).refine((ids) => ids.length > 0, 'Select at least one judge'),
})

// Invite judge by email (optionally straight onto a round)
const inviteSchema = z.strictObject({
    ...baseFields,
    project_id: optional(id('Project ID')),
    round_number: optional(integer('Round number', 1, roundModel.MAX_ROUNDS)),
    name: text('Judge name', 2, 100),
    email: z.string({ error: 'Email is required' }).trim().toLowerCase().pipe(z.email('Enter a valid email address').max(150)),
    mobile: optional(z.string().trim().refine((value) => /^\+?\d{6,15}$/.test(value.replace(/[\s-]/g, '')), 'Enter a valid mobile number')
        .pipe(z.string().max(20, 'Enter a valid mobile number'))),
    expertise: optionalText('Expertise', 150),
}).refine((data) => Boolean(data.project_id) === Boolean(data.round_number), {
    path: ['round_number'], message: 'Send project_id and round_number together',
})

// New Audition Round
const createRoundSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
    round_name: text('Round name', 2, 100),
    round_date: dateField('Date'),
    start_time: timeField('Time'),
    // Venue = in person
    mode: z.preprocess(
        (value) => (typeof value === 'string' && value.trim().toLowerCase() === 'venue' ? 'in_person' : value),
        choice('Mode', ['in_person', 'online'])
    ),
    venue: optionalText('Venue', 255),
    city: optionalText('City', 100),
    slots: optional(integer('Max participants', 1, 10000)),
    duration_minutes: withDefault('60', integer('Duration (minutes)', 1, 600)),
    instructions: optionalText('Instructions', 2000),
    judge_ids: idList('Judge ID', MAX_JUDGES),
}).superRefine((data, ctx) => {
    if (data.mode === 'in_person' && !data.venue) ctx.addIssue({ code: 'custom', path: ['venue'], message: 'Venue is required for a venue round' })
})

// Schedule Audition: the selected applicants for one round
const scheduleSchema = z.strictObject({
    ...roundFields,
    application_ids: idList('Application ID', 100).refine((ids) => ids.length > 0, 'Select at least one applicant'),
})

// ---------- Helpers ----------

const todayInIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)

// "Lakshmi Raman" -> "L. Raman" (Judge Assignment chips)
const shortName = (name) => {
    const parts = String(name).trim().split(/\s+/)
    return parts.length > 1 ? `${parts[0][0]}. ${parts.at(-1)}` : parts[0]
}

// Judge row: "Bharatanatyam · 22 yrs · Head judge" or "Contemporary · Invited, pending"
const judgeCard = async (req, judge, selectedIds = []) => {
    const invited = judge.joinStatus === '2'
    return {
        judge_id: judge.judgeId,
        name: judge.judgeName,
        short_name: shortName(judge.judgeName),
        email: judge.email,
        photo: await resolveImageUrl(req, JUDGE_PHOTO_DIR, judge.photo),
        is_verified: judge.isVerified === '1',
        expertise: judge.expertise,
        experience_years: judge.experienceYears,
        designation: judge.designation,
        join_status: invited ? 'invited' : 'joined',
        subtitle: [judge.expertise, invited ? 'Invited, pending' : null,
            !invited && judge.experienceYears ? `${judge.experienceYears} yrs` : null,
            !invited ? judge.designation : null].filter(Boolean).join(' · '),
        is_selected: selectedIds.includes(judge.judgeId),
    }
}

// The organization's round; sends the error and returns null when not found
const loadRound = async (res, data) => {
    const round = await roundModel.findRound(data.project_id, data.customer_id, data.round_number)
    if (!round) sendError(res, 404, 'Audition round not found for this project', 'round_number')
    return round
}

const { roundTitle } = roundModel

// ---------- Handlers ----------

// POST /judges: Add judges sheet (Your panel / Verified experts / Invited, search)
const listJudges = async (req, res) => {
    const result = judgesSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        const round = data.project_id ? await loadRound(res, data) : null
        if (data.project_id && !round) return

        const { rows, counts, assigned } = await roundModel.listJudges(data.customer_id, { tab: data.tab, search: data.search, roundId: round?.roundId })
        const selectedIds = assigned.map((judge) => judge.judgeId)

        return res.status(200).json({
            success: true,
            message: rows.length ? 'Judges fetched successfully' : 'No judges found',
            data: {
                // "Round 2 · Performance · judges score each candidate"
                round: round ? { project_id: round.projectId, round_number: round.roundNumber, round_name: round.roundName, title: roundTitle(round) } : {},
                subtitle: round ? `${roundTitle(round)} · judges score each candidate` : 'Judges score each candidate',
                note: 'Scores are averaged across all judges in the round',
                tab: data.tab,
                tabs: JUDGE_TABS.map((tab) => ({ ...tab, count: counts[tab.value] })),
                selected_ids: selectedIds,
                selected_count: selectedIds.length,
                judges: await Promise.all(rows.map((judge) => judgeCard(req, judge, selectedIds))),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Judges')
    }
}

// POST /project/round/judges: "Add 3 Judges" (the checked judges become the round's judges)
const setRoundJudges = async (req, res) => {
    const result = roundJudgesSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        const round = await loadRound(res, data)
        if (!round) return
        if (round.projectStatus === 'closed') return sendError(res, 409, 'This project is closed', 'project_id')

        const availableIds = await roundModel.findAvailableJudgeIds(data.customer_id, data.judge_ids)
        const unknown = data.judge_ids.find((judgeId) => !availableIds.includes(judgeId))
        if (unknown) return sendError(res, 404, `Judge ${unknown} is not available`, 'judge_ids')

        await roundModel.setRoundJudges(round.roundId, data.judge_ids)
        logger.info('Round judges saved', { projectId: round.projectId, roundNumber: round.roundNumber, judges: data.judge_ids.length })

        const judges = await roundModel.listRoundJudges(round.roundId)
        return res.status(200).json({
            success: true,
            message: `${judges.length} judge${judges.length === 1 ? '' : 's'} added to ${roundTitle(round)}`,
            data: {
                project_id: round.projectId,
                round_number: round.roundNumber,
                judges_count: judges.length,
                judges: await Promise.all(judges.map((judge) => judgeCard(req, judge, data.judge_ids))),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Round judges')
    }
}

// POST /judges/invite: Invite judge by email (joins the organization's panel as "Invited, pending")
const inviteJudge = async (req, res) => {
    const result = inviteSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        const round = data.project_id ? await loadRound(res, data) : null
        if (data.project_id && !round) return

        // An email already in the directory: reuse the judge the organization can use, otherwise refuse
        let judge = await roundModel.findJudgeByEmail(data.email)
        let message = 'Invitation saved'
        if (judge) {
            const usable = judge.status === '1' && (judge.ownerCustomerId === null || judge.ownerCustomerId === data.customer_id)
                || (await roundModel.findAvailableJudgeIds(data.customer_id, [judge.judgeId])).length > 0
            if (!usable) return sendError(res, 409, 'This email is already registered as a judge', 'email')
            message = 'This judge is already in the directory'
        } else {
            judge = await roundModel.inviteJudge(data.customer_id, {
                judgeName: data.name,
                email: data.email,
                mobile: data.mobile ?? null,
                expertise: data.expertise,
            })
            logger.info('Judge invited', { customerId: data.customer_id, judgeId: judge.judgeId })
        }
        if (round) {
            await roundModel.addRoundJudge(round.roundId, judge.judgeId)
            message += ` and added to ${roundTitle(round)}`
        }

        return res.status(200).json({
            success: true,
            message,
            data: {
                round: round ? { project_id: round.projectId, round_number: round.roundNumber, title: roundTitle(round) } : {},
                judge: await judgeCard(req, judge, round ? [judge.judgeId] : []),
            },
        })
    } catch (error) {
        const dbError = error.cause || error
        if (dbError.code === 'ER_DUP_ENTRY') return sendError(res, 409, 'This email is already registered as a judge', 'email')
        return handleServerError(res, error, 'Invite judge')
    }
}

// POST /project/round/create: New Audition Round (added after the project's last round, with its judges)
const createRound = async (req, res) => {
    const result = createRoundSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        if (data.round_date < todayInIndia()) return sendError(res, 400, 'Date cannot be in the past', 'round_date')

        const availableIds = await roundModel.findAvailableJudgeIds(data.customer_id, data.judge_ids)
        const unknown = data.judge_ids.find((judgeId) => !availableIds.includes(judgeId))
        if (unknown) return sendError(res, 404, `Judge ${unknown} is not available`, 'judge_ids')

        const online = data.mode === 'online'
        const saved = await roundModel.createRound(data.project_id, data.customer_id, {
            roundName: data.round_name,
            mode: data.mode,
            roundDate: data.round_date,
            startTime: data.start_time,
            city: online ? null : data.city,
            venue: online ? null : data.venue,
            slots: data.slots ?? null,
            durationMinutes: data.duration_minutes,
            instructions: data.instructions,
        }, data.judge_ids)
        if (saved.notFound) return sendError(res, 404, 'Project not found', 'project_id')
        if (saved.closed) return sendError(res, 409, 'This project is closed', 'project_id')
        if (saved.tooMany) return sendError(res, 409, `A project can have up to ${roundModel.MAX_ROUNDS} audition rounds`, 'project_id')
        logger.info('Audition round created', { projectId: data.project_id, roundNumber: saved.roundNumber })

        const round = await roundModel.findRound(data.project_id, data.customer_id, saved.roundNumber)
        const judges = await roundModel.listRoundJudges(round.roundId)
        return res.status(200).json({
            success: true,
            message: `${roundTitle(round)} created`,
            data: {
                project_id: round.projectId,
                round_number: round.roundNumber,
                round_name: round.roundName,
                round_date: data.round_date,
                start_time: data.start_time,
                mode: data.mode,
                venue: online ? null : data.venue,
                city: online ? null : data.city,
                max_participants: data.slots ?? null,
                duration_minutes: data.duration_minutes,
                instructions: data.instructions,
                judges: await Promise.all(judges.map((judge) => judgeCard(req, judge, data.judge_ids))),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Create round')
    }
}

// POST /project/applicants/schedule: "Schedule Audition (3)" for the selected applicants
const scheduleAudition = async (req, res) => {
    const result = scheduleSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        const round = await loadRound(res, data)
        if (!round) return
        if (round.projectStatus !== 'published') return sendError(res, 409, 'Auditions can be scheduled only for a published project', 'project_id')

        const saved = await roundModel.scheduleApplicants({ projectId: round.projectId, round, applicationIds: data.application_ids })
        if (saved.notOpen) {
            return sendError(res, 409, `These applicants cannot be scheduled (not found, rejected or already selected): ${saved.notOpen.join(', ')}`, 'application_ids')
        }
        if (saved.full) {
            return sendError(res, 409, `${roundTitle(round)} has only ${saved.placesLeft} place${saved.placesLeft === 1 ? '' : 's'} left`, 'application_ids')
        }
        logger.info('Auditions scheduled', { projectId: round.projectId, roundNumber: round.roundNumber, scheduled: saved.scheduled.length })

        const [participants, counts] = await Promise.all([
            roundModel.countRoundParticipants(round.projectId, round.roundNumber),
            applicantModel.countByStatus(round.projectId),
        ])
        return res.status(200).json({
            success: true,
            message: saved.scheduled.length
                ? `Audition scheduled for ${saved.scheduled.length} applicant${saved.scheduled.length === 1 ? '' : 's'} · ${roundTitle(round)}`
                : `The selected applicants are already scheduled for ${roundTitle(round)}`,
            data: {
                project_id: round.projectId,
                round_number: round.roundNumber,
                round_name: round.roundName,
                round_date: round.roundDate,
                scheduled_ids: saved.scheduled,
                already_scheduled_ids: saved.alreadyScheduled,
                participants,
                max_participants: round.slots,
                counts,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Schedule audition')
    }
}

// ---------- Audition calendar ----------

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const INVITE_LABELS = {
    not_notified: 'Not yet notified',
    notified: 'Invitation sent',
    confirmed: 'Confirmed',
    reschedule_requested: 'Reschedule requested',
}

const calendarSchema = z.strictObject({
    ...baseFields,
    // The selected day (default today); the week strip is the Monday-Sunday week of it
    date: optional(dateField('Date')),
    project_id: optional(id('Project ID')),
    // day: the selected day's slots; list: every slot of the selected day's month, by day
    view: withDefault('day', choice('View', ['day', 'list'])),
})

const slotSchema = z.strictObject({ ...roundFields, application_id: id('Application ID') })
const rescheduleSchema = slotSchema.extend({
    slot_time: timeField('Time'),
    // Optional: another day (default the current slot day)
    slot_date: optional(dateField('Date')),
})

const toDate = (day) => new Date(`${day}T00:00:00Z`)
const dayText = (date) => date.toISOString().slice(0, 10)
const addDays = (day, days) => dayText(new Date(toDate(day).getTime() + days * 86400000))
// "2026-11-14" -> "Sat, 14 Nov"
const dateLabel = (day) => {
    const date = toDate(day)
    return `${DAY_NAMES[date.getUTCDay()]}, ${date.getUTCDate()} ${MONTH_NAMES[date.getUTCMonth()]}`
}
// "10:40:00" -> "10:40" and "10:40 AM"
const shortTime = (value) => (value ? String(value).slice(0, 5) : null)
const timeLabel = (value) => {
    if (!value) return null
    const [hours, minutes] = String(value).split(':').map(Number)
    return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`
}

// One day's rounds: "SAT, 14 NOV · ROUND 2 · 12 SLOTS" with the applicants by time
const groupRounds = async (req, rows) => {
    const groups = []
    for (const row of rows) {
        let group = groups.find((item) => item.project_id === row.projectId && item.round_number === row.roundNumber)
        if (!group) {
            group = { project_id: row.projectId, project_name: row.projectName, round_number: row.roundNumber, round_name: row.roundName, mode: row.mode, max_participants: row.slots, items: [] }
            groups.push(group)
        }
        const canChange = row.roundStatus === 'scheduled'
        group.items.push({
            application_id: row.applicationId,
            customer_id: row.customerId,
            name: `${row.firstName} ${row.lastName || ''}`.trim(),
            profile_image: await resolveImageUrl(req, 'customers', row.profileImage),
            time: shortTime(row.slotTime),
            time_text: timeLabel(row.slotTime),
            invite_status: row.inviteStatus,
            status_label: INVITE_LABELS[row.inviteStatus],
            reschedule_note: row.inviteStatus === 'reschedule_requested' ? row.rescheduleNote : null,
            round_status: row.roundStatus,
            // Calendar-clock icon / send icon
            can_reschedule: canChange,
            can_notify: canChange,
        })
    }
    return groups.map((group) => ({
        ...group,
        slots_count: group.max_participants ?? group.items.length,
        scheduled_count: group.items.length,
    }))
}

// POST /auditions/calendar: November 2026 week strip (dots on days with auditions) and the selected day's slots
const getAuditionCalendar = async (req, res) => {
    const result = calendarSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        if (data.project_id && !(await applicantModel.findProject(data.project_id, data.customer_id))) {
            return sendError(res, 404, 'Project not found', 'project_id')
        }

        const today = todayInIndia()
        const selected = data.date ?? today
        const weekStart = addDays(selected, -((toDate(selected).getUTCDay() + 6) % 7))
        const weekEnd = addDays(weekStart, 6)
        const monthStart = `${selected.slice(0, 7)}-01`
        const monthEnd = addDays(`${addDays(monthStart, 32).slice(0, 7)}-01`, -1)
        const isList = data.view === 'list'
        const from = isList ? monthStart : weekStart
        const to = isList ? monthEnd : weekEnd

        const [auditionDates, rows] = await Promise.all([
            roundModel.listAuditionDates(data.customer_id, { from: weekStart < from ? weekStart : from, to: weekEnd > to ? weekEnd : to, projectId: data.project_id }),
            roundModel.listSlots(data.customer_id, isList ? { from: monthStart, to: monthEnd, projectId: data.project_id } : { from: selected, to: selected, projectId: data.project_id }),
        ])

        const week = Array.from({ length: 7 }, (_, index) => {
            const day = addDays(weekStart, index)
            return {
                date: day,
                day_letter: DAY_NAMES[toDate(day).getUTCDay()][0],
                day_number: toDate(day).getUTCDate(),
                has_auditions: auditionDates.includes(day),
                is_selected: day === selected,
                is_today: day === today,
            }
        })
        const titled = (day, groups) => groups.map((group) => ({
            ...group,
            title: `${dateLabel(day)} · Round ${group.round_number} · ${group.slots_count} slot${group.slots_count === 1 ? '' : 's'}`.toUpperCase(),
        }))

        let days = []
        if (isList) {
            const byDay = [...new Set(rows.map((row) => row.day))]
            days = await Promise.all(byDay.map(async (day) => ({
                date: day,
                date_label: dateLabel(day),
                rounds: titled(day, await groupRounds(req, rows.filter((row) => row.day === day))),
            })))
        }
        const rounds = isList ? [] : titled(selected, await groupRounds(req, rows))

        return res.status(200).json({
            success: true,
            message: rows.length ? 'Audition schedule fetched successfully' : 'No auditions on this day',
            data: {
                view: data.view,
                month_label: `${FULL_MONTHS[Number(selected.slice(5, 7)) - 1]} ${selected.slice(0, 4)}`,
                selected_date: selected,
                date_label: dateLabel(selected),
                week,
                previous_week: addDays(weekStart, -7),
                next_week: addDays(weekStart, 7),
                audition_dates: auditionDates,
                // view = day
                rounds,
                // view = list
                days,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Audition calendar')
    }
}

// The applicant's slot for reschedule / notify; sends the error and returns null when it cannot be changed
const loadSlot = async (req, res, data) => {
    if (!(await findOrganization(req, res, data))) return null
    const slot = await roundModel.findSlot(data.customer_id, { projectId: data.project_id, roundNumber: data.round_number, applicationId: data.application_id })
    if (!slot) {
        sendError(res, 404, 'This applicant is not scheduled for this round', 'application_id')
        return null
    }
    if (slot.roundStatus !== 'scheduled' || ['rejected', 'selected'].includes(slot.applicationStatus)) {
        sendError(res, 409, 'This audition can no longer be changed', 'application_id')
        return null
    }
    return slot
}

const slotData = (slot, values) => ({
    application_id: slot.applicationId,
    project_id: slot.projectId,
    round_number: slot.roundNumber,
    date: values.day,
    date_label: dateLabel(values.day),
    time: shortTime(values.slotTime),
    time_text: timeLabel(values.slotTime),
    invite_status: values.inviteStatus,
    status_label: INVITE_LABELS[values.inviteStatus],
})

// Reschedule sheet: the slots of a day run every 20 minutes from the round's start time until 18:00
const DAY_END = '18:00:00'
const rescheduleOptionsSchema = slotSchema.extend({
    // The selected day (default the applicant's current slot day)
    date: optional(dateField('Date')),
})

// POST /audition/reschedule-options: Reschedule sheet (applicant, 3 days, available slots of the selected day)
const getRescheduleOptions = async (req, res) => {
    const result = rescheduleOptionsSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const slot = await loadSlot(req, res, data)
        if (!slot) return
        const today = todayInIndia()
        const selected = data.date ?? (slot.day < today ? today : slot.day)
        if (selected < today) return sendError(res, 400, 'Date cannot be in the past', 'date')

        // The day before, the selected day and the day after (no past days)
        let first = addDays(selected, -1)
        if (first < today) first = today
        const days = [0, 1, 2].map((index) => addDays(first, index))

        const booked = await roundModel.listBookedTimes(slot, [selected])
        const bookedTimes = booked.map((item) => item.time)
        // Now in India: today's slots that have passed cannot be picked
        const nowTime = new Date(Date.now() + 330 * 60000).toISOString().slice(11, 16)
        const slots = []
        for (let timeValue = String(slot.roundStartTime ?? roundModel.DEFAULT_START).slice(0, 8);
            timeValue <= DAY_END && slots.length < 60;
            timeValue = roundModel.addMinutes(timeValue, roundModel.SLOT_MINUTES)) {
            const isCurrent = selected === slot.day && String(slot.slotTime ?? '').slice(0, 8) === timeValue
            const isBooked = bookedTimes.includes(timeValue)
            const isPast = selected === today && timeValue.slice(0, 5) <= nowTime
            slots.push({
                time: shortTime(timeValue),
                time_text: timeLabel(timeValue),
                value: timeValue,
                is_available: !isBooked && !isPast && !isCurrent,
                is_booked: isBooked,
                is_current: isCurrent,
            })
            if (timeValue === '23:59:00') break
        }

        return res.status(200).json({
            success: true,
            message: 'Reschedule options fetched successfully',
            data: {
                application_id: slot.applicationId,
                project_id: slot.projectId,
                round_number: slot.roundNumber,
                applicant: {
                    name: `${slot.firstName} ${slot.lastName || ''}`.trim(),
                    profile_image: await resolveImageUrl(req, 'customers', slot.profileImage),
                    invite_status: slot.inviteStatus,
                    // "Requested a later slot" (the talent's note) or the status
                    subtitle: slot.inviteStatus === 'reschedule_requested' && slot.rescheduleNote ? slot.rescheduleNote : INVITE_LABELS[slot.inviteStatus],
                },
                current: { date: slot.day, date_label: dateLabel(slot.day), time: shortTime(slot.slotTime), time_text: timeLabel(slot.slotTime) },
                selected_date: selected,
                dates: days.map((day) => ({
                    date: day,
                    day_number: toDate(day).getUTCDate(),
                    day_name: DAY_NAMES[toDate(day).getUTCDay()],
                    is_selected: day === selected,
                })),
                slot_minutes: roundModel.SLOT_MINUTES,
                available_count: slots.filter((item) => item.is_available).length,
                slots,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Reschedule options')
    }
}

// POST /audition/reschedule: a new time (and optionally day) for the applicant's audition; the talent is asked to confirm
const rescheduleAudition = async (req, res) => {
    const result = rescheduleSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const slot = await loadSlot(req, res, data)
        if (!slot) return
        const day = data.slot_date ?? slot.day
        if (day < todayInIndia()) return sendError(res, 400, 'Date cannot be in the past', 'slot_date')
        if (await roundModel.isSlotTaken(slot, day, data.slot_time)) {
            return sendError(res, 409, `${timeLabel(data.slot_time)} on ${dateLabel(day)} is already booked for another applicant`, 'slot_time')
        }

        await roundModel.updateSlot(slot, { slotDate: day, slotTime: data.slot_time, rescheduleNote: null }, {
            title: `Audition rescheduled · Round ${slot.roundNumber}`,
            message: `${slot.projectName} · ${roundTitle(slot)} is now on ${dateLabel(day)} at ${timeLabel(data.slot_time)}. Please confirm your slot.`,
        })
        logger.info('Audition rescheduled', { projectId: slot.projectId, applicationId: slot.applicationId, roundNumber: slot.roundNumber })

        return res.status(200).json({
            success: true,
            message: `Audition moved to ${dateLabel(day)}, ${timeLabel(data.slot_time)}. The applicant has been notified.`,
            data: slotData(slot, { day, slotTime: data.slot_time, inviteStatus: 'notified' }),
        })
    } catch (error) {
        return handleServerError(res, error, 'Reschedule audition')
    }
}

// POST /audition/notify: sends the applicant their audition slot (or a reminder once confirmed)
const notifyAudition = async (req, res) => {
    const result = slotSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const slot = await loadSlot(req, res, data)
        if (!slot) return
        const confirmed = slot.inviteStatus === 'confirmed'
        const when = [dateLabel(slot.day), slot.slotTime ? timeLabel(slot.slotTime) : null].filter(Boolean).join(' at ')

        await roundModel.updateSlot(slot, { inviteStatus: confirmed ? 'confirmed' : 'notified' }, confirmed
            ? { title: `Reminder · Round ${slot.roundNumber}`, message: `${slot.projectName} · ${roundTitle(slot)} on ${when}.` }
            : { title: `Audition scheduled · Round ${slot.roundNumber}`, message: `${slot.projectName} · ${roundTitle(slot)} on ${when}. Please confirm your slot.` })
        logger.info('Audition notification sent', { projectId: slot.projectId, applicationId: slot.applicationId, roundNumber: slot.roundNumber })

        return res.status(200).json({
            success: true,
            message: confirmed ? 'Reminder sent to the applicant' : 'Audition details sent to the applicant',
            data: slotData(slot, { day: slot.day, slotTime: slot.slotTime, inviteStatus: confirmed ? 'confirmed' : 'notified' }),
        })
    } catch (error) {
        return handleServerError(res, error, 'Notify audition')
    }
}

// ---------- Evaluation ----------

// Criteria of the Evaluation screen, in screen order: form field -> column
const CRITERIA = [
    { key: 'skill', label: 'Skill', column: 'skillScore' },
    { key: 'performance', label: 'Performance', column: 'performanceScore' },
    { key: 'presentation', label: 'Presentation', column: 'presentationScore' },
    { key: 'creativity', label: 'Creativity', column: 'creativityScore' },
]
const MAX_SCORE = 10

// 0 to 10, at most one decimal ("8.5"); a number is accepted too
const scoreField = (label) => z.preprocess(
    (value) => (typeof value === 'number' ? String(value) : value),
    z.string({ error: `${label} score is required` }).trim()
        .regex(/^\d{1,2}(\.\d)?$/, `${label} score must be a number from 0 to 10 (one decimal at most)`)
        .transform(Number)
        .refine((value) => value <= MAX_SCORE, `${label} score must be a number from 0 to 10`)
)

const evaluationSchema = z.strictObject({
    ...roundFields,
    // Optional: which applicant (default: the first one not evaluated yet)
    application_id: optional(id('Application ID')),
})
const submitEvaluationSchema = z.strictObject({
    ...roundFields,
    application_id: id('Application ID'),
    ...Object.fromEntries(CRITERIA.map((item) => [item.key, scoreField(item.label)])),
    remarks: optionalText('Judge remarks', 500),
})

// Overall Score = average of the criteria, one decimal (9 + 8.5 + 8 + 9 -> 8.6)
const overallScore = (scores) => Math.round((scores.reduce((sum, value) => sum + value, 0) / scores.length) * 10) / 10
const scoreValue = (value) => (value === null || value === undefined ? 0 : Number(value))

// The round's applicants, or sends the error and returns null
const loadEvaluationRound = async (req, res, data) => {
    if (!(await findOrganization(req, res, data))) return null
    const round = await loadRound(res, data)
    if (!round) return null
    const rows = await roundModel.listRoundEvaluations(round.projectId, round.roundNumber)
    if (!rows.length) {
        sendError(res, 404, 'No applicants are scheduled for this round yet', 'round_number')
        return null
    }
    return { round, rows }
}

// Evaluation screen data for one applicant of the round
const evaluationData = async (req, round, rows, index) => {
    const row = rows[index]
    const isEvaluated = Boolean(row.evaluatedAt)
    const slotText = row.slotTime ? `Slot ${timeLabel(row.slotTime)}` : null
    // Next / previous applicant to evaluate (arrows or "Submit Evaluation" -> next)
    const nextPending = rows.find((item, position) => position > index && !item.evaluatedAt && item.status !== 'absent')
        ?? rows.find((item, position) => position < index && !item.evaluatedAt && item.status !== 'absent')
    return {
        project_id: round.projectId,
        project_name: round.projectName,
        round_number: round.roundNumber,
        round_title: roundTitle(round),
        position: index + 1,
        total: rows.length,
        // "4 / 12"
        position_text: `${index + 1} / ${rows.length}`,
        evaluated_count: rows.filter((item) => item.evaluatedAt).length,
        applicant: {
            application_id: row.applicationId,
            customer_id: row.customerId,
            name: `${row.firstName} ${row.lastName || ''}`.trim(),
            profile_image: await resolveImageUrl(req, 'customers', row.profileImage),
            category: row.categoryName,
            slot_date: row.slotDate,
            slot_time: shortTime(row.slotTime),
            slot_time_text: timeLabel(row.slotTime),
            // "Classical Dance · Slot 11:20 AM"
            subtitle: [row.categoryName, slotText].filter(Boolean).join(' · '),
        },
        criteria: CRITERIA.map((item) => ({ key: item.key, label: item.label, score: scoreValue(row[item.column]), max_score: MAX_SCORE })),
        overall_score: scoreValue(row.score),
        max_score: MAX_SCORE,
        remarks: row.remarks ?? '',
        round_status: row.status,
        is_evaluated: isEvaluated,
        is_absent: row.status === 'absent',
        evaluated_at: row.evaluatedAt,
        previous_application_id: index > 0 ? rows[index - 1].applicationId : null,
        next_application_id: index < rows.length - 1 ? rows[index + 1].applicationId : null,
        // The next applicant still to evaluate (null = everyone is evaluated)
        next_pending_application_id: nextPending ? nextPending.applicationId : null,
    }
}

// POST /project/evaluation: Evaluation screen (applicant, "4 / 12", criteria scores, overall score, remarks)
const getEvaluation = async (req, res) => {
    const result = evaluationSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const loaded = await loadEvaluationRound(req, res, data)
        if (!loaded) return
        const { round, rows } = loaded

        let index
        if (data.application_id) {
            index = rows.findIndex((row) => row.applicationId === data.application_id)
            if (index < 0) return sendError(res, 404, 'This applicant is not scheduled for this round', 'application_id')
        } else {
            index = rows.findIndex((row) => !row.evaluatedAt && row.status !== 'absent')
            if (index < 0) index = 0
        }

        return res.status(200).json({
            success: true,
            message: 'Evaluation fetched successfully',
            data: await evaluationData(req, round, rows, index),
        })
    } catch (error) {
        return handleServerError(res, error, 'Evaluation fetch')
    }
}

// POST /project/evaluation/submit: saves the criteria scores and remarks (a second submit updates them)
const submitEvaluation = async (req, res) => {
    const result = submitEvaluationSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const loaded = await loadEvaluationRound(req, res, data)
        if (!loaded) return
        const { round, rows } = loaded
        if (round.projectStatus === 'draft') return sendError(res, 409, 'Publish the project before evaluating applicants', 'project_id')

        const index = rows.findIndex((row) => row.applicationId === data.application_id)
        if (index < 0) return sendError(res, 404, 'This applicant is not scheduled for this round', 'application_id')
        const row = rows[index]
        if (row.status === 'absent') return sendError(res, 409, 'This applicant was marked absent for this round', 'application_id')

        const overall = overallScore(CRITERIA.map((item) => data[item.key]))
        await roundModel.saveEvaluation(row.applicationRoundId, row.applicationId, {
            ...Object.fromEntries(CRITERIA.map((item) => [item.column, data[item.key].toFixed(1)])),
            score: overall.toFixed(1),
            remarks: data.remarks ?? null,
        })
        logger.info('Applicant evaluated', { projectId: round.projectId, roundNumber: round.roundNumber, applicationId: row.applicationId })

        const updated = await roundModel.listRoundEvaluations(round.projectId, round.roundNumber)
        const position = updated.findIndex((item) => item.applicationId === row.applicationId)
        return res.status(200).json({
            success: true,
            message: `Evaluation submitted. Overall score ${overall.toFixed(1)}.`,
            data: await evaluationData(req, round, updated, position),
        })
    } catch (error) {
        return handleServerError(res, error, 'Evaluation submit')
    }
}

module.exports = {
    getEvaluation,
    submitEvaluation,
    listJudges,
    setRoundJudges,
    inviteJudge,
    createRound,
    scheduleAudition,
    getAuditionCalendar,
    getRescheduleOptions,
    rescheduleAudition,
    notifyAudition,
    INVITE_LABELS,
    dateLabel,
    timeLabel,
    idList,
}
