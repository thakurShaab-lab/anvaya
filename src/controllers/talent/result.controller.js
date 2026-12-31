const { z } = require('zod')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { IMAGE_DIRS } = require('./home.controller')
const { checkTalent } = require('./myApplication.controller')
const resultModel = require('../../models/talent/result.model')

const { id, integer, choice, withDefault, baseFields } = fields
const optional = (schema) => z.preprocess((value) => (value === '' || value === null ? undefined : value), schema.optional())

const TABS = [
    { value: 'latest', label: 'Latest' },
    { value: 'my_results', label: 'My Results' },
    { value: 'winners', label: 'Winners' },
]
const POSITION_LABELS = { winner: 'Winner', runner_up: 'Runner Up' }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const SCORE_MAX = 10
const NEW_DAYS = 7
const SHORTLIST_PREVIEW = 5

const listSchema = z.strictObject({
    ...baseFields,
    tab: withDefault('latest', choice('Tab', TABS.map((tab) => tab.value))),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
})

const projectSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
})

const historySchema = z.strictObject({
    ...baseFields,
    // Default: the latest year with activity
    year: optional(integer('Year', 2000, 2100)),
    category_id: optional(id('Category ID')),
})

// ---------- Helpers ----------

// "2026-10-03 ..." -> "3 Oct"
const dayMonth = (value) => {
    const [, month, day] = String(value).slice(0, 10).split('-').map(Number)
    return `${day} ${MONTHS[month - 1]}`
}
const yearOf = (value) => Number(String(value).slice(0, 4))
const toDateTime = (value) => (value ? String(value).slice(0, 19) : null)
const todayInIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
const isNew = (announcedAt) => Date.now() - new Date(`${String(announcedAt).slice(0, 19).replace(' ', 'T')}+05:30`).getTime() < NEW_DAYS * 86400000
const fullName = (person) => [person.firstName, person.lastName].filter(Boolean).join(' ')
const scoreOf = (value) => (value === null || value === undefined ? null : Number(value))

// selected | not_selected | null (did not apply)
const myResult = (row) => {
    if (!row.myStatus) return null
    return row.myStatus === 'selected' ? 'selected' : 'not_selected'
}
const myResultLabel = (row) => {
    const result = myResult(row)
    if (!result) return null
    if (result === 'not_selected') return 'Not selected'
    return POSITION_LABELS[row.myPosition] ?? "You're selected"
}

const projectData = async (req, row) => ({
    project_id: row.projectId,
    project_name: row.projectName,
    organization_name: row.organizationName,
    cover_image: await resolveImageUrl(req, IMAGE_DIRS.project, row.coverImage),
    announced_at: toDateTime(row.resultsAnnouncedAt),
    // "Kalakshetra Arts Foundation · 3 Oct"
    subtitle: [row.organizationName, dayMonth(row.resultsAnnouncedAt)].filter(Boolean).join(' · '),
    is_new: isNew(row.resultsAnnouncedAt),
})

const resultItem = async (req, row) => ({
    ...(await projectData(req, row)),
    my_result: myResult(row),
    my_result_label: myResultLabel(row),
    result_position: row.myPosition ?? null,
})

const personData = async (req, person, customerId) => (person
    ? {
        customer_id: person.customerId,
        name: fullName(person),
        city: person.city,
        profile_image: await resolveImageUrl(req, IMAGE_DIRS.customer, person.profileImage),
        score: scoreOf(person.score),
        score_max: SCORE_MAX,
        is_you: person.customerId === customerId,
    }
    : {})

// ---------- Handlers ----------

// POST /results: tab latest | my_results | winners
const listResults = async (req, res) => {
    const result = listSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data
    const page = { limit: data.limit, offset: (data.page - 1) * data.limit }

    try {
        if (!(await checkTalent(req, res, data))) return null

        let highlight = {}
        let items
        let total
        if (data.tab === 'winners') {
            const winners = await resultModel.listWinners(page)
            total = winners.total
            items = await Promise.all(winners.rows.map(async (row) => ({
                ...(await projectData(req, row)),
                winner: await personData(req, row, data.customer_id),
            })))
        } else {
            // Latest: the talent's new selection is the highlight card, not repeated in the list
            const selection = data.tab === 'latest' ? await resultModel.findNewSelection(data.customer_id) : null
            if (selection) highlight = { ...(await resultItem(req, selection)), label: "NEW · YOU'RE SELECTED" }

            const results = await resultModel.listResults(data.customer_id, {
                mine: data.tab === 'my_results',
                excludeProjectId: selection?.projectId,
            }, page)
            total = results.total
            items = await Promise.all(results.rows.map((row) => resultItem(req, row)))
        }

        return res.status(200).json({
            success: true,
            message: total || highlight.label ? 'Results fetched successfully' : 'No results announced yet',
            data: {
                tab: data.tab,
                tabs: TABS,
                highlight,
                total,
                page: data.page,
                limit: data.limit,
                total_pages: Math.ceil(total / data.limit),
                results: items,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Results')
    }
}

// POST /result/details: Result of a project (selected / not selected), winner, runner up, shortlisted preview
const getResultDetails = async (req, res) => {
    const result = projectSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await checkTalent(req, res, data))) return null
        const project = await resultModel.findResultProject(data.project_id, data.customer_id)
        if (!project) return sendError(res, 404, 'Results are not announced for this project', 'project_id')

        const [winner, runnerUp, shortlisted] = await Promise.all([
            resultModel.listProjectTalents(project.projectId, 'winner', 1),
            resultModel.listProjectTalents(project.projectId, 'runner_up', 1),
            resultModel.listProjectTalents(project.projectId, 'shortlisted', SHORTLIST_PREVIEW),
        ])

        const outcome = myResult(project)
        let mine = {}
        if (outcome) {
            const isSelected = outcome === 'selected'
            const titles = {
                winner: "Congratulations! You're the Winner",
                runner_up: "Congratulations! You're the Runner Up",
            }
            mine = {
                result: outcome,
                result_label: myResultLabel(project),
                result_position: project.myPosition ?? null,
                title: isSelected ? (titles[project.myPosition] ?? "Congratulations! You've Been Selected") : 'Thank you for performing',
                // "Lead Dancer · Nritya Utsav 2026"
                subtitle: [project.openingsRole, project.projectName].filter(Boolean).join(' · '),
                message: isSelected
                    ? null
                    : [
                        "You weren't selected this time.",
                        project.entriesCount > 1 ? `Judges received ${project.entriesCount.toLocaleString('en-IN')} entries.` : null,
                        project.myFeedback,
                        'Your scores and feedback are below.',
                    ].filter(Boolean).join(' '),
                feedback: project.myFeedback,
                score: scoreOf(project.myScore),
                score_max: SCORE_MAX,
                round_reached: project.roundReached,
                rounds_count: project.roundsCount,
                round_reached_text: project.roundReached && project.roundsCount ? `${project.roundReached} of ${project.roundsCount}` : null,
            }
        }

        return res.status(200).json({
            success: true,
            message: 'Result fetched successfully',
            data: {
                ...(await projectData(req, project)),
                category_id: project.categoryId,
                openings_role: project.openingsRole,
                entries_count: project.entriesCount,
                // null when the talent did not apply to this project
                my_result: mine,
                winner: await personData(req, winner.rows[0], data.customer_id),
                runner_up: await personData(req, runnerUp.rows[0], data.customer_id),
                shortlisted: {
                    count: shortlisted.total,
                    preview: await Promise.all(shortlisted.rows.map(async (person) => ({
                        customer_id: person.customerId,
                        name: fullName(person),
                        profile_image: await resolveImageUrl(req, IMAGE_DIRS.customer, person.profileImage),
                    }))),
                    // "+5" after the preview images
                    more_count: Math.max(shortlisted.total - shortlisted.rows.length, 0),
                },
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Result details')
    }
}

// POST /result/shortlisted: all shortlisted candidates of an announced project, by score
const listShortlisted = async (req, res) => {
    const result = projectSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await checkTalent(req, res, data))) return null
        const project = await resultModel.findResultProject(data.project_id, data.customer_id)
        if (!project) return sendError(res, 404, 'Results are not announced for this project', 'project_id')

        const shortlisted = await resultModel.listProjectTalents(project.projectId, 'shortlisted', 200)
        const candidates = await Promise.all(shortlisted.rows.map(async (person, index) => ({
            rank: index + 1,
            ...(await personData(req, person, data.customer_id)),
            result_position: person.resultPosition ?? null,
        })))

        return res.status(200).json({
            success: true,
            message: 'Shortlisted candidates fetched successfully',
            data: {
                project_id: project.projectId,
                project_name: project.projectName,
                title: `Shortlisted · ${shortlisted.total}`,
                count: shortlisted.total,
                candidates,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Shortlisted candidates')
    }
}

// POST /participation-history: Applied / Auditions / Awards counts and the timeline, by year and category
const getParticipationHistory = async (req, res) => {
    const result = historySchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await checkTalent(req, res, data))) return null
        const { applications, rounds } = await resultModel.listParticipation(data.customer_id)
        const today = todayInIndia()

        const events = applications.flatMap((application) => {
            const attended = rounds.filter((round) => round.applicationId === application.applicationId)
            const base = { project_id: application.projectId, application_id: application.applicationId, categoryId: application.categoryId }
            const list = [{ ...base, type: 'applied', label: 'Applied', title: application.projectName, date: application.appliedAt }]

            for (const round of attended) {
                list.push({ ...base, type: 'audition', label: 'Audition', title: `Round ${round.roundNumber} · ${application.projectName}`, date: round.roundDate })
            }
            if (application.resultsAnnouncedAt) {
                if (application.status === 'selected') {
                    const position = POSITION_LABELS[application.resultPosition] ?? 'Selected'
                    list.push({ ...base, type: 'award', label: 'Award', title: `${position} · ${application.projectName}`, date: application.resultsAnnouncedAt })
                } else {
                    const reached = Math.max(0, ...attended.map((round) => round.roundNumber))
                    list.push({
                        ...base,
                        type: 'result',
                        label: 'Result',
                        title: reached ? `${application.projectName} · Round ${reached}` : application.projectName,
                        date: application.resultsAnnouncedAt,
                    })
                }
            }
            // Selected and the project has ended
            const ended = application.endDate && String(application.endDate).slice(0, 10) < today
            if (application.status === 'selected' && ended) {
                list.push({ ...base, type: 'completed', label: 'Completed', title: application.projectName, date: application.endDate })
            }
            return list
        })

        const years = [...new Set(events.map((event) => yearOf(event.date)))].sort((a, b) => b - a)
        const year = data.year ?? years[0] ?? yearOf(today)
        const categories = [...new Map(applications
            .filter((application) => application.categoryName)
            .map((application) => [application.categoryId, { category_id: application.categoryId, category_name: application.categoryName }])).values()]

        const shown = events
            .filter((event) => yearOf(event.date) === year && (!data.category_id || event.categoryId === data.category_id))
            .sort((a, b) => String(b.date).localeCompare(String(a.date)))
        const countOf = (type) => shown.filter((event) => event.type === type).length

        return res.status(200).json({
            success: true,
            message: shown.length ? 'Participation history fetched successfully' : 'No participation found',
            data: {
                year,
                category_id: data.category_id ?? null,
                filters: { years: years.length ? years : [year], categories },
                counts: { applied: countOf('applied'), auditions: countOf('audition'), awards: countOf('award') },
                timeline: shown.map(({ categoryId, date, ...event }) => ({
                    ...event,
                    date: toDateTime(date),
                    // "3 OCT · AWARD"
                    date_label: `${dayMonth(date).toUpperCase()} · ${event.label.toUpperCase()}`,
                })),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Participation history')
    }
}

module.exports = { listResults, getResultDetails, listShortlisted, getParticipationHistory }
