const { z } = require('zod')
const logger = require('../../utils/logger')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError, findOrganization } = require('./project.controller')
const applicantModel = require('../../models/organization/applicant.model')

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

// The organization's project; sends the error and returns null when not found
const findProject = async (res, data) => {
    const project = await applicantModel.findProject(data.project_id, data.customer_id)
    if (!project) sendError(res, 404, 'Project not found', 'project_id')
    return project
}

const splitIds = (value) => (value ? String(value).split(',').map(Number).filter(Boolean) : [])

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

        const skillNames = await applicantModel.findSkillNames([...new Set(rows.flatMap((row) => splitIds(row.skillIds)))])

        const applicants = await Promise.all(rows.map(async (row) => ({
            application_id: row.applicationId,
            customer_id: row.customerId,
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

module.exports = { listApplicants, updateApplicantStatus }
