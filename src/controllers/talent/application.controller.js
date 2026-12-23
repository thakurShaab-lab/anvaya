const { z } = require('zod')
const logger = require('../../utils/logger')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { appId, deviceId } = require('./register.validation')
const applicationModel = require('../../models/talent/application.model')

const id = (label) => z.preprocess(
    (value) => (typeof value === 'number' ? String(value) : value),
    z.string({ error: `${label} is required` }).trim().regex(/^[1-9]\d{0,9}$/, `Enter a valid ${label.toLowerCase()}`).transform(Number)
)

const applySchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    customer_id: id('Customer ID'),
    project_id: id('Project ID'),
})

// "Restrict to South India": Tamil Nadu, Kerala, Karnataka, Andhra Pradesh, Telangana (names or codes)
const SOUTH_INDIA_STATES = ['tamil nadu', 'tn', 'kerala', 'kl', 'karnataka', 'ka', 'andhra pradesh', 'ap', 'telangana', 'ts', 'tg']

const sendError = (res, status, message, field = null) => res.status(status).json({ success: false, message, field })

const sendBadRequest = (res, error) => {
    const issue = error.issues[0]
    const field = issue.path.length ? issue.path.join('.') : null
    return res.status(400).json({
        success: false,
        message: field ? withFieldName(fieldLabel(issue.path), issue.message) : issue.message,
        field,
    })
}

const handleServerError = (res, error, action) => {
    const dbError = error.cause || error
    logger.error(`${action} failed`, { code: dbError.code, message: dbError.message })

    const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
    if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
    return sendError(res, 500, 'Something went wrong. Please try again later.')
}

// First eligibility rule the talent does not meet, as a message; null when eligible
const eligibilityProblem = (talent, project) => {
    if (project.minAge !== null && project.maxAge !== null) {
        if (talent.age === null) return 'Add your date of birth to your profile to apply'
        if (talent.age < project.minAge || talent.age > project.maxAge) {
            return `This project is for applicants aged ${project.minAge} to ${project.maxAge}`
        }
    }
    if (project.gender !== 'any') {
        if (!talent.gender) return 'Add your gender to your profile to apply'
        if (talent.gender !== project.gender) return `This project is only for ${project.gender} applicants`
    }
    if (project.minExperienceYears > 0) {
        if (talent.experienceYears === null) return 'Add your experience level to your profile to apply'
        if (talent.experienceYears < project.minExperienceYears) {
            return `This project needs at least ${project.minExperienceYears} years of experience`
        }
    }
    if (project.restrictToSouthIndia === '1' && !SOUTH_INDIA_STATES.includes(String(talent.state || '').trim().toLowerCase())) {
        return 'This project is only for applicants from Tamil Nadu, Kerala, Karnataka, Andhra Pradesh and Telangana'
    }
    // At least one of the required skills
    if (project.skillIds.length && !project.skillIds.some((skillId) => talent.skillIds.includes(skillId))) {
        return 'You do not have any of the skills this project requires'
    }
    return null
}

const applicationData = (project, application) => ({
    application_id: application.applicationId,
    project_id: project.projectId,
    project_name: project.projectName,
    status: application.status,
    application_fee: Number(application.applicationFee),
    payment_status: application.paymentStatus,
    applied_at: application.appliedAt,
})

// POST /project/apply: a logged-in talent (customer type 1) applies to a published project before its deadline
const applyToProject = async (req, res) => {
    const result = applySchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (req.tokenCustomerId !== data.customer_id) return sendError(res, 403, 'You are not logged in to this account', 'customer_id')

        const talent = await applicationModel.findTalent(data.customer_id)
        if (!talent) return sendError(res, 404, 'Account not found', 'customer_id')
        if (talent.customerType !== '1') return sendError(res, 403, 'Only talent / artist accounts can apply to projects', 'customer_id')
        if (talent.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.', 'customer_id')
        if (talent.appId !== data.app_id || talent.deviceId !== data.device_id) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        const project = await applicationModel.findProjectForApplication(data.project_id)
        if (!project || project.status === 'draft') return sendError(res, 404, 'Project not found', 'project_id')
        if (!project.isOpen) return sendError(res, 409, 'Applications for this project are closed', 'project_id')

        const existing = await applicationModel.findApplication(data.project_id, data.customer_id)
        if (existing) return sendError(res, 409, 'You have already applied to this project', 'project_id')

        const problem = eligibilityProblem(talent, project)
        if (problem) return sendError(res, 403, problem, 'project_id')

        const paid = project.isPaid === '1'
        const created = await applicationModel.createApplication({
            projectId: data.project_id,
            customerId: data.customer_id,
            applicationFee: paid ? project.applicationFee : '0.00',
            paymentStatus: paid ? 'pending' : 'free',
        })
        if (!created) return sendError(res, 409, 'You have already applied to this project', 'project_id')
        logger.info('Project application created', { customerId: data.customer_id, projectId: data.project_id })

        const application = await applicationModel.findApplication(data.project_id, data.customer_id)
        return res.status(201).json({
            success: true,
            message: paid ? 'Application submitted. Please pay the application fee to complete it.' : 'Application submitted successfully',
            data: applicationData(project, application),
        })
    } catch (error) {
        return handleServerError(res, error, 'Project application')
    }
}

module.exports = { applyToProject, SOUTH_INDIA_STATES, eligibilityProblem }
