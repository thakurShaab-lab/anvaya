const { z } = require('zod')
const logger = require('../../utils/logger')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError, findOrganization } = require('./project.controller')
const applicantModel = require('../../models/organization/applicant.model')
const { listTalentCategories } = require('../../models/talent/category.model')

const { id, integer, optionalText, choice, withDefault, baseFields } = fields
const optional = (schema) => z.preprocess((value) => (value === '' || value === null ? undefined : value), schema.optional())

const STATUSES = ['applied', 'shortlisted', 'rejected']

// Applicants screen: search + Category / Age / Location / Status filters, sort and paging (all optional)
const listSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
    search: optionalText('Search', 100),
    category_id: optional(id('Category ID')),
    skill_id: optional(id('Skill ID')),
    min_age: optional(integer('Minimum age', 1, 100)),
    max_age: optional(integer('Maximum age', 1, 100)),
    state: optionalText('State', 100),
    city: optionalText('City', 100),
    status: optional(choice('Status', STATUSES)),
    sort: withDefault('score', choice('Sort', ['score', 'newest'])),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
}).refine((data) => !data.min_age || !data.max_age || data.min_age <= data.max_age, {
    path: ['max_age'], message: 'Maximum age cannot be less than the minimum age',
})

const statusSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
    application_id: id('Application ID'),
    status: choice('Status', STATUSES),
})

// Reject applicant popup: the header and the reasons
const rejectFormSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
    application_id: id('Application ID'),
})

// Reject: reason_id (one of the active reasons, shared with the applicant) + note (optional)
const rejectSchema = rejectFormSchema.extend({
    reason_id: id('Reason ID'),
    note: optionalText('Note', 500),
})

// The organization's project; sends the error and returns null when not found
const findProject = async (res, data) => {
    const project = await applicantModel.findProject(data.project_id, data.customer_id)
    if (!project) sendError(res, 404, 'Project not found', 'project_id')
    return project
}

const splitIds = (value) => (value ? String(value).split(',').map(Number).filter(Boolean) : [])

// Applicant cards: photo, name, skills ("Kathak · Bharatanatyam"), experience and city ("5 yrs · Jaipur"), score, status
const applicantCards = async (req, rows, withProject = false) => {
    const skillNames = await applicantModel.findSkillNames([...new Set(rows.flatMap((row) => splitIds(row.skillIds)))])
    return Promise.all(rows.map(async (row) => ({
        application_id: row.applicationId,
        customer_id: row.customerId,
        ...(withProject ? { project_id: row.projectId, project_name: row.projectName } : {}),
        name: `${row.firstName} ${row.lastName || ''}`.trim(),
        profile_image: await resolveImageUrl(req, 'customers', row.profileImage),
        skills: splitIds(row.skillIds).map((skillId) => skillNames.get(skillId)).filter(Boolean),
        experience_label: row.experienceLabel,
        experience_years: row.experienceYears,
        age: row.age,
        gender: row.gender,
        city: row.city,
        state: row.state,
        score: row.score === null ? null : Number(row.score),
        status: row.status,
        is_shortlisted: row.status === 'shortlisted',
        payment_status: row.paymentStatus,
        applied_at: row.appliedAt,
    })))
}

// POST /project/applicants: talents who applied to the organization's project
const listApplicants = async (req, res) => {
    const result = listSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        const project = await findProject(res, data)
        if (!project) return

        const filters = {
            search: data.search,
            categoryId: data.category_id,
            skillId: data.skill_id,
            minAge: data.min_age,
            maxAge: data.max_age,
            state: data.state,
            city: data.city,
            status: data.status,
        }
        const [{ rows, total }, counts, states] = await Promise.all([
            applicantModel.listApplicants(project.projectId, filters, {
                sort: data.sort,
                limit: data.limit,
                offset: (data.page - 1) * data.limit,
            }),
            applicantModel.countByStatus(project.projectId),
            applicantModel.findApplicantStates(project.projectId),
        ])

        const applicants = await applicantCards(req, rows)

        return res.status(200).json({
            success: true,
            message: applicants.length ? 'Applicants fetched successfully' : 'No applicants found',
            data: {
                project: { project_id: project.projectId, project_name: project.projectName, status: project.status },
                counts,
                filter_options: { states, statuses: STATUSES, sort: ['score', 'newest'] },
                page: data.page,
                limit: data.limit,
                total,
                has_more: data.page * data.limit < total,
                applicants,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Project applicants')
    }
}

// All applicants of the organization's projects: every filter optional (Applicants screen + Filters sheet)
const PROJECT_TYPES = ['in_person', 'online', 'hybrid']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const allListSchema = z.strictObject({
    ...baseFields,
    project_id: optional(id('Project ID')),
    search: optionalText('Search', 100),
    category_id: optional(id('Category ID')),
    skill_id: optional(id('Skill ID')),
    min_age: optional(integer('Minimum age', 1, 100)),
    max_age: optional(integer('Maximum age', 1, 100)),
    state: optionalText('Location', 100),
    city: optionalText('City', 100),
    status: optional(choice('Status', STATUSES)),
    project_type: withDefault('any', choice('Project type', ['any', ...PROJECT_TYPES])),
    audition_month: optional(z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Audition date must be a month like 2026-11')),
    deadline_days: optional(integer('Application deadline', 1, 365)),
    free_only: z.preprocess((value) => String(value ?? '0').trim().toLowerCase() || '0', choice('Free only', ['0', '1', 'true', 'false'])),
    // popularity = highest score first (same as score)
    sort: withDefault('popularity', choice('Sort', ['popularity', 'score', 'newest'])),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
}).refine((data) => !data.min_age || !data.max_age || data.min_age <= data.max_age, {
    path: ['max_age'], message: 'Maximum age cannot be less than the minimum age',
})

// "2026-11" -> { from: '2026-11-01', to: '2026-12-01' }
const monthRange = (month) => {
    if (!month) return null
    const [year, monthNumber] = month.split('-').map(Number)
    const next = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, '0')}`
    return { from: `${month}-01`, to: `${next}-01` }
}
const monthLabel = (month) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

// POST /applicants: talents who applied to any of the logged-in organization's projects
const listAllApplicants = async (req, res) => {
    const result = allListSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        // project_id (optional) must be one of the organization's projects
        if (data.project_id && !(await findProject(res, data))) return

        const organization = { organizationId: data.customer_id }
        const scope = { ...organization, projectId: data.project_id }
        const filters = {
            search: data.search,
            categoryId: data.category_id,
            skillId: data.skill_id,
            minAge: data.min_age,
            maxAge: data.max_age,
            state: data.state,
            city: data.city,
            status: data.status,
            projectType: data.project_type === 'any' ? null : data.project_type,
            auditionMonth: monthRange(data.audition_month),
            deadlineDays: data.deadline_days,
            freeOnly: ['1', 'true'].includes(data.free_only),
        }
        const [{ rows, total }, counts, states, projects, months, categories] = await Promise.all([
            applicantModel.listApplicants(scope, filters, {
                sort: data.sort === 'newest' ? 'newest' : 'score',
                limit: data.limit,
                offset: (data.page - 1) * data.limit,
            }),
            applicantModel.countByStatus(scope),
            applicantModel.findApplicantStates(organization),
            applicantModel.listOrganizationProjects(data.customer_id),
            applicantModel.findAuditionMonths(data.customer_id),
            listTalentCategories(),
        ])
        const applicants = await applicantCards(req, rows, true)
        const appliedFilters = [data.project_id, data.category_id, data.skill_id, data.min_age || data.max_age, data.state, data.city,
            data.status, filters.projectType, data.audition_month, data.deadline_days, filters.freeOnly].filter(Boolean).length

        return res.status(200).json({
            success: true,
            message: applicants.length ? 'Applicants fetched successfully' : 'No applicants found',
            data: {
                counts,
                applied_filters: appliedFilters,
                filter_options: {
                    projects: projects.map((project) => ({ project_id: project.projectId, project_name: project.projectName })),
                    categories: categories.map((category) => ({ category_id: category.categoryId, category_name: category.categoryName })),
                    states,
                    statuses: STATUSES,
                    project_types: [
                        { value: 'any', label: 'Any' },
                        { value: 'in_person', label: 'In person' },
                        { value: 'online', label: 'Online' },
                        { value: 'hybrid', label: 'Hybrid' },
                    ],
                    audition_months: months.map((month) => ({ value: month, label: monthLabel(month) })),
                    deadline_days: [
                        { value: '7', label: 'Next 7 days' },
                        { value: '14', label: 'Next 14 days' },
                        { value: '30', label: 'Next 30 days' },
                    ],
                    sort: [
                        { value: 'popularity', label: 'Popularity' },
                        { value: 'newest', label: 'Newest' },
                    ],
                },
                page: data.page,
                limit: data.limit,
                total,
                total_pages: Math.ceil(total / data.limit),
                has_more: data.page * data.limit < total,
                applicants,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'All applicants')
    }
}

const STATUS_MESSAGES = {
    shortlisted: 'Applicant shortlisted',
    rejected: 'Applicant rejected',
    applied: 'Applicant moved back to applied',
}

// POST /project/applicant-status: Shortlist / reject an applicant, or move them back to applied
const updateApplicantStatus = async (req, res) => {
    const result = statusSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        const project = await findProject(res, data)
        if (!project) return

        const application = await applicantModel.findApplication(data.application_id, project.projectId)
        if (!application) return sendError(res, 404, 'Applicant not found for this project', 'application_id')

        if (application.status !== data.status) {
            await applicantModel.updateApplicationStatus(data.application_id, project.projectId, data.status)
            logger.info('Applicant status changed', { projectId: project.projectId, applicationId: data.application_id, status: data.status })
        }

        return res.status(200).json({
            success: true,
            message: STATUS_MESSAGES[data.status],
            data: {
                application_id: data.application_id,
                project_id: project.projectId,
                status: data.status,
                is_shortlisted: data.status === 'shortlisted',
                counts: await applicantModel.countByStatus(project.projectId),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Applicant status')
    }
}

// "Nritya Utsav 2026 · Round 1"
const rejectSubtitle = (applicant) => [applicant.projectName, applicant.roundNumber ? `Round ${applicant.roundNumber}` : null]
    .filter(Boolean).join(' · ')

// The organization's project and the applicant; sends the error and returns null when not found
const loadRejectApplicant = async (req, res, data) => {
    if (!(await findOrganization(req, res, data))) return null
    const project = await findProject(res, data)
    if (!project) return null
    const applicant = await applicantModel.findRejectApplicant(data.application_id, project.projectId)
    if (!applicant) {
        sendError(res, 404, 'Applicant not found for this project', 'application_id')
        return null
    }
    return { project, applicant }
}

// POST /project/applicant/reject-form: Reject <name>? popup (header + active reasons)
const getRejectForm = async (req, res) => {
    const result = rejectFormSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const loaded = await loadRejectApplicant(req, res, data)
        if (!loaded) return
        const { project, applicant } = loaded
        const reasons = await applicantModel.listRejectReasons()

        return res.status(200).json({
            success: true,
            message: reasons.length ? 'Reject reasons fetched successfully' : 'No reject reasons are available right now',
            data: {
                application_id: applicant.applicationId,
                project_id: project.projectId,
                status: applicant.status,
                title: `Reject ${applicant.name}?`,
                name: applicant.name,
                profile_image: await resolveImageUrl(req, 'customers', applicant.profileImage),
                project_name: applicant.projectName,
                round_number: applicant.roundNumber,
                subtitle: rejectSubtitle(applicant),
                reasons: reasons.map((reason) => ({ reason_id: reason.reasonId, reason_name: reason.reasonName })),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Reject form')
    }
}

// POST /project/applicant/reject: rejects the applicant with the reason (and note); the talent is notified
const rejectApplicant = async (req, res) => {
    const result = rejectSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const loaded = await loadRejectApplicant(req, res, data)
        if (!loaded) return
        const { project, applicant } = loaded
        if (applicant.status === 'rejected') return sendError(res, 409, 'This applicant is already rejected', 'application_id')
        if (applicant.status === 'selected') return sendError(res, 409, 'A selected applicant cannot be rejected', 'application_id')

        const reason = await applicantModel.findRejectReason(data.reason_id)
        if (!reason) return sendError(res, 400, 'Select a valid reason', 'reason_id')

        await applicantModel.updateApplicationStatus(applicant.applicationId, project.projectId, 'rejected', {
            reasonId: reason.reasonId,
            reasonName: reason.reasonName,
            note: data.note,
        })
        logger.info('Applicant rejected', { projectId: project.projectId, applicationId: applicant.applicationId, reasonId: reason.reasonId })

        return res.status(200).json({
            success: true,
            message: `${applicant.name} has been rejected`,
            data: {
                application_id: applicant.applicationId,
                project_id: project.projectId,
                status: 'rejected',
                reason_id: reason.reasonId,
                reason_name: reason.reasonName,
                note: data.note,
                counts: await applicantModel.countByStatus(project.projectId),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Reject applicant')
    }
}

module.exports = { listApplicants, listAllApplicants, updateApplicantStatus, getRejectForm, rejectApplicant }
