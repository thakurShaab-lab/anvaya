const { z } = require('zod')
const { findCustomer } = require('../../models/talent/experience.model')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { IMAGE_DIRS } = require('./home.controller')
const { applicationCode, dateTimeText } = require('./application.controller')
const myApplicationModel = require('../../models/talent/myApplication.model')
const roundModel = require('../../models/organization/round.model')

const INVITE_LABELS = {
    not_notified: 'Not yet notified',
    notified: 'Please confirm',
    confirmed: 'Confirmed',
    reschedule_requested: 'Reschedule requested',
}
// The talent can answer once told, while the round is scheduled and its day has not passed
const canRespond = (slot, day) => slot.inviteStatus !== 'not_notified' && slot.status !== 'completed' && slot.status !== 'absent'
    && slot.roundStatus !== 'completed' && slot.roundStatus !== 'absent'
    && String(day).slice(0, 10) >= new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)

const { id, integer, choice, withDefault, baseFields } = fields

const TABS = [
    { value: 'all', label: 'All' },
    { value: 'applied', label: 'Applied' },
    { value: 'shortlisted', label: 'Shortlisted' },
    { value: 'selected', label: 'Selected' },
    { value: 'rejected', label: 'Rejected' },
]

// completed = selected and the project has ended
const STATUS_LABELS = {
    applied: 'Applied',
    under_review: 'Under Review',
    shortlisted: 'Shortlisted',
    selected: 'Selected',
    rejected: 'Rejected',
    completed: 'Completed',
}

const ROUND_STATUS_LABELS = { completed: 'Completed', scheduled: 'Scheduled', absent: 'Missed', upcoming: 'Upcoming' }
const MODE_LABELS = { online: 'Online', in_person: 'In person' }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const SCORE_MAX = 10
const TOTAL_STEPS = 6

const listSchema = z.strictObject({
    ...baseFields,
    status: withDefault('all', choice('Status', TABS.map((tab) => tab.value))),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
})

const applicationSchema = z.strictObject({
    ...baseFields,
    application_id: id('Application ID'),
})

const auditionSchema = z.strictObject({
    ...baseFields,
    application_id: id('Application ID'),
    // Optional: the round to show; default the talent's next scheduled round
    round_number: z.preprocess((value) => (value === '' || value === null ? undefined : value), integer('Round number', 1, 255).optional()),
})

// ---------- Helpers ----------

// Talent account of the token, on its registered app / device; sends the error and returns false otherwise
const checkTalent = async (req, res, data) => {
    let problem = null
    if (req.tokenCustomerId !== data.customer_id) problem = [403, 'You are not logged in to this account', 'customer_id']
    else {
        const customer = await findCustomer(data.customer_id)
        if (!customer) problem = [404, 'Account not found', 'customer_id']
        else if (customer.customerType !== '1') problem = [403, 'Only talent / artist accounts have applications', 'customer_id']
        else if (customer.status !== '1') problem = [403, 'Your account is inactive. Please contact support.', 'customer_id']
        else if (customer.appId !== data.app_id || customer.deviceId !== data.device_id) {
            problem = [403, 'This app / device is not registered for this account', 'device_id']
        }
    }
    if (!problem) return true
    sendError(res, ...problem)
    return false
}

// The talent's submitted application with its rounds; sends the error and returns null when not found
const loadMyApplication = async (req, res, data) => {
    if (!(await checkTalent(req, res, data))) return null
    const application = await myApplicationModel.findMyApplication(data.application_id, data.customer_id)
    if (!application) sendError(res, 404, 'Application not found', 'application_id')
    return application
}

const displayStatus = (application) => (application.status === 'selected' && application.projectEnded ? 'completed' : application.status)

const ymd = (value) => String(value).slice(0, 10).split('-').map(Number)
// "2026-11-14" -> "14 Nov"
const dayMonth = (value) => {
    const [, month, day] = ymd(value)
    return `${day} ${MONTHS[month - 1]}`
}
// "11:00:00" -> "11:00 AM"
const timeText = (value) => {
    if (!value) return null
    const [hours, minutes] = String(value).split(':').map(Number)
    return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`
}
// "2026-12-29" (dates are saved in India time)
const todayInIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
const roundTitle = (round) => `Round ${round.roundNumber} – ${round.roundName}`

const documentsList = (value) => {
    let list = value
    if (typeof list === 'string') {
        try { list = JSON.parse(list) } catch { list = [] }
    }
    return Array.isArray(list) ? list.map(String).filter(Boolean) : []
}

// Each round of the project with the talent's result (no result yet = upcoming)
const roundsWithResults = (application) => application.rounds.map((round) => {
    const result = application.results.find((item) => item.roundNumber === round.roundNumber) ?? null
    return { round, result, status: result?.status ?? 'upcoming' }
})

const projectHeader = async (req, application) => ({
    application_id: application.applicationId,
    application_code: applicationCode(application, application.projectName),
    project_id: application.projectId,
    project_name: application.projectName,
    organization_name: application.organizationName,
    cover_image: await resolveImageUrl(req, IMAGE_DIRS.project, application.coverImage),
})

// ---------- Handlers ----------

// POST /applications: My Applications, tab status = all | applied | shortlisted | selected | rejected
const listMyApplications = async (req, res) => {
    const result = listSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await checkTalent(req, res, data))) return null
        const { rows, counts, total } = await myApplicationModel.listMyApplications(data.customer_id, data.status, {
            limit: data.limit,
            offset: (data.page - 1) * data.limit,
        })

        const applications = await Promise.all(rows.map(async (row) => {
            const status = displayStatus(row)
            return {
                ...(await projectHeader(req, row)),
                status,
                status_label: STATUS_LABELS[status],
                payment_status: row.paymentStatus,
                submitted_at: String(row.appliedAt).slice(0, 19),
                submitted_text: `Submitted ${dayMonth(row.appliedAt)}`,
            }
        }))

        return res.status(200).json({
            success: true,
            message: total ? 'Applications fetched successfully' : 'No applications found',
            data: {
                status: data.status,
                tabs: TABS.map((tab) => ({ ...tab, count: counts[tab.value] })),
                total,
                page: data.page,
                limit: data.limit,
                total_pages: Math.ceil(total / data.limit),
                applications,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'My applications')
    }
}

// POST /application/status: Application Status timeline
const getApplicationStatus = async (req, res) => {
    const result = applicationSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const application = await loadMyApplication(req, res, result.data)
        if (!application) return null

        const { status, statusDates } = application
        const rounds = roundsWithResults(application)
        const isRejected = status === 'rejected'
        const isResult = status === 'selected' || isRejected
        // Rejected: the steps it reached before (from the history); otherwise the current status
        const reached = (step, statuses) => statuses.includes(status) || (isRejected && Boolean(statusDates[step]))

        const scheduledRounds = rounds.filter((item) => item.result)
        const nextRound = scheduledRounds.find((item) => item.status === 'scheduled') ?? scheduledRounds.at(-1)
        const completedRounds = rounds.filter((item) => item.status === 'completed')
        const allRoundsDone = rounds.length > 0 && completedRounds.length === rounds.length
        const lastRound = application.rounds.at(-1)
        const expectedDate = lastRound?.roundDate ?? application.endDate
        const latest = (values) => values.filter(Boolean).sort().at(-1) ?? null

        const steps = [
            { key: 'submitted', title: 'Application Submitted', done: true, date: application.appliedAt },
            {
                key: 'under_review',
                title: 'Under Review',
                done: reached('under_review', ['under_review', 'shortlisted', 'selected']) || (isRejected && reached('shortlisted', [])),
                date: statusDates.under_review,
            },
            { key: 'shortlisted', title: 'Shortlisted', done: reached('shortlisted', ['shortlisted', 'selected']), date: statusDates.shortlisted },
            {
                // Done once the date of the talent's scheduled (or last attended) round has arrived
                key: 'audition_scheduled',
                title: 'Audition Scheduled',
                done: Boolean(nextRound) && String(nextRound.round.roundDate).slice(0, 10) <= todayInIndia(),
                note: nextRound ? `Round ${nextRound.round.roundNumber} · ${dayMonth(nextRound.round.roundDate)}` : null,
                showNote: true,
            },
            {
                key: 'final_selection',
                title: 'Final Selection',
                done: allRoundsDone || status === 'selected',
                date: allRoundsDone
                    ? latest(completedRounds.map((item) => item.result.updatedAt ?? item.result.createdAt))
                    : statusDates.selected,
                note: expectedDate && !allRoundsDone && status !== 'selected' ? `Expected ${MONTHS[ymd(expectedDate)[1] - 1]} ${ymd(expectedDate)[0]}` : null,
            },
            {
                key: 'result',
                title: 'Result',
                done: isResult,
                date: isResult ? statusDates[status] : null,
                note: isResult ? STATUS_LABELS[status] : null,
            },
        ].map((step) => ({
            key: step.key,
            title: step.title,
            is_done: step.done,
            date: step.done && step.date ? String(step.date).slice(0, 19) : null,
            // Done: "28 Sep 2026, 6:12 PM" (or the note when there is no date); not done: the note ("Round 2 · 14 Nov")
            subtitle: (step.done && step.date && !step.showNote ? dateTimeText(step.date) : step.note) ?? null,
            result: step.key === 'result' && isResult ? status : null,
        }))

        const doneSteps = steps.filter((step) => step.is_done).length
        const currentStep = steps.reduce((last, step, index) => (step.is_done ? index + 1 : last), 1)
        const shownStatus = displayStatus(application)

        return res.status(200).json({
            success: true,
            message: 'Application status fetched successfully',
            data: {
                ...(await projectHeader(req, application)),
                status: shownStatus,
                status_label: STATUS_LABELS[shownStatus],
                payment_status: application.paymentStatus,
                current_step: currentStep,
                total_steps: TOTAL_STEPS,
                done_steps: doneSteps,
                badge_text: `${STATUS_LABELS[shownStatus]} · Step ${currentStep} of ${TOTAL_STEPS}`,
                // Rejected: the reason the organization shared, and its note ({} otherwise)
                rejection: application.status === 'rejected' && (application.rejectReason || application.rejectNote)
                    ? { reason: application.rejectReason ?? null, note: application.rejectNote ?? null }
                    : {},
                timeline: steps,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Application status')
    }
}

// POST /application/rounds: Audition Rounds
const getApplicationRounds = async (req, res) => {
    const result = applicationSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const application = await loadMyApplication(req, res, result.data)
        if (!application) return null

        const rounds = roundsWithResults(application).map(({ round, result: roundResult, status }) => {
            let subtitle = 'Date to be announced'
            if (status === 'completed' || status === 'absent') {
                subtitle = `${round.roundType || MODE_LABELS[round.mode]} · ${dayMonth(round.roundDate)}`
            } else if (status === 'scheduled') {
                subtitle = [dayMonth(round.roundDate), timeText(round.startTime), round.mode === 'online' ? 'Online' : round.city]
                    .filter(Boolean).join(' · ')
            }
            return {
                round_number: round.roundNumber,
                round_name: round.roundName,
                title: roundTitle(round),
                round_type: round.roundType,
                mode: round.mode,
                status,
                status_label: ROUND_STATUS_LABELS[status],
                subtitle,
                score: status === 'completed' && roundResult.score !== null ? Number(roundResult.score) : null,
                score_max: SCORE_MAX,
                remarks: status === 'completed' ? roundResult.remarks : null,
                // "View Audition Details" button
                can_view_details: status === 'scheduled',
            }
        })

        return res.status(200).json({
            success: true,
            message: rounds.length ? 'Audition rounds fetched successfully' : 'No audition rounds found',
            data: {
                ...(await projectHeader(req, application)),
                rounds_count: rounds.length,
                rounds,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Audition rounds')
    }
}

// POST /application/audition-details: Audition Details of a round the talent is scheduled for (or attended)
const getAuditionDetails = async (req, res) => {
    const result = auditionSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const application = await loadMyApplication(req, res, data)
        if (!application) return null

        const rounds = roundsWithResults(application).filter((item) => item.result)
        const picked = data.round_number
            ? rounds.find((item) => item.round.roundNumber === data.round_number)
            : (rounds.find((item) => item.status === 'scheduled') ?? rounds.at(-1))
        if (!picked) return sendError(res, 404, 'Audition details are not available yet', data.round_number ? 'round_number' : 'application_id')

        const { round, status, result: myRound } = picked
        // The talent's own slot (Audition schedule), else the round's date and start time
        const auditionDate = myRound.slotDate ?? round.roundDate
        const auditionTime = myRound.slotTime ?? round.startTime
        const [year, month, day] = ymd(auditionDate)
        const isOnline = round.mode === 'online'
        const venue = isOnline
            ? null
            : [round.venue, round.venue && round.city && round.venue.toLowerCase().includes(round.city.toLowerCase()) ? null : round.city]
                .filter(Boolean).join(', ') || null

        // Add to Calendar: local (India) date-times; the end = start + the round's duration
        const startTime = String(auditionTime ?? '09:00:00').slice(0, 8)
        const start = new Date(Date.UTC(year, month - 1, day, ...startTime.split(':').map(Number)))
        const end = new Date(start.getTime() + (round.durationMinutes || 60) * 60000)
        const localText = (date) => date.toISOString().slice(0, 19).replace('T', ' ')
        const contactText = [round.contactName, round.contactRole].filter(Boolean).join(' · ')

        return res.status(200).json({
            success: true,
            message: 'Audition details fetched successfully',
            data: {
                ...(await projectHeader(req, application)),
                round_number: round.roundNumber,
                round_name: round.roundName,
                round_label: `Round ${round.roundNumber} · ${round.roundName}`,
                round_type: round.roundType,
                status,
                status_label: ROUND_STATUS_LABELS[status],
                mode: round.mode,
                mode_label: MODE_LABELS[round.mode],
                date: auditionDate,
                date_day: String(day),
                date_month: MONTHS[month - 1].toUpperCase(),
                date_text: `${day} ${MONTHS[month - 1]} ${year}`,
                time: timeText(auditionTime),
                reporting_time: timeText(round.reportingTime),
                // Confirm / Request reschedule (POST /application/audition/respond)
                invitation: {
                    invite_status: myRound.inviteStatus,
                    status_label: INVITE_LABELS[myRound.inviteStatus],
                    reschedule_note: myRound.inviteStatus === 'reschedule_requested' ? myRound.rescheduleNote : null,
                    can_respond: canRespond(myRound, auditionDate),
                },
                duration_minutes: round.durationMinutes,
                venue,
                city: round.city,
                instructions: round.instructions,
                documents_to_carry: documentsList(round.documentsToCarry),
                contact: round.contactName || round.contactPhone
                    ? { name: round.contactName, role: round.contactRole, phone: round.contactPhone, text: contactText || null }
                    : {},
                calendar: {
                    title: `${application.projectName} – ${roundTitle(round)}`,
                    start: localText(start),
                    end: localText(end),
                    timezone: 'Asia/Kolkata',
                    location: venue ?? MODE_LABELS[round.mode],
                    description: round.instructions,
                },
                directions_url: venue ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venue)}` : null,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Audition details')
    }
}

// POST /application/audition/respond: the talent confirms the audition slot, or asks the organization to reschedule
const respondSchema = z.strictObject({
    ...baseFields,
    application_id: id('Application ID'),
    round_number: integer('Round number', 1, 255),
    response: choice('Response', ['confirm', 'reschedule']),
    // Reason / preferred time for a reschedule request
    note: z.preprocess((value) => (value === '' || value === null ? undefined : value),
        z.string().trim().max(500, 'Note must be 500 characters or less').optional()),
})

const respondToAudition = async (req, res) => {
    const result = respondSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await checkTalent(req, res, data))) return null
        const slot = await roundModel.findMySlot(data.customer_id, data.application_id, data.round_number)
        if (!slot) return sendError(res, 404, 'You are not scheduled for this round', 'round_number')
        if (!canRespond(slot, slot.day) || ['rejected', 'selected'].includes(slot.applicationStatus)) {
            return sendError(res, 409, 'This audition can no longer be changed', 'round_number')
        }

        const inviteStatus = data.response === 'confirm' ? 'confirmed' : 'reschedule_requested'
        await roundModel.saveSlotResponse(slot.applicationRoundId, inviteStatus, data.note ?? null)

        return res.status(200).json({
            success: true,
            message: inviteStatus === 'confirmed' ? 'Audition slot confirmed' : 'Reschedule request sent to the organization',
            data: {
                application_id: data.application_id,
                round_number: slot.roundNumber,
                date: slot.day,
                time: timeText(slot.slotTime),
                invite_status: inviteStatus,
                status_label: INVITE_LABELS[inviteStatus],
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Audition response')
    }
}

module.exports = { checkTalent, listMyApplications, getApplicationStatus, getApplicationRounds, getAuditionDetails, respondToAudition }
