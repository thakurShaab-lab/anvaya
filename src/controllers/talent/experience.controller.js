const { z } = require('zod')
const logger = require('../../utils/logger')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { appId, deviceId, cleanText } = require('./register.validation')
const experienceModel = require('../../models/talent/experience.model')

const emptyToUndefined = (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value)

const requiredText = (label, max) => z.string({ error: `${label} is required` })
    .transform(cleanText)
    .pipe(z.string().min(1, `${label} is required`).max(max, `${label} must be ${max} characters or fewer`))

// "YYYY-MM" (as on the form, e.g. Jun 2022 = "2022-06") or "YYYY-MM-DD". "YYYY-MM" is saved as the 1st of the month.
const monthOrDate = (label) => z.string({ error: `${label} is required` }).trim()
    .regex(/^\d{4}-\d{2}(-\d{2})?$/, `${label} must be in YYYY-MM or YYYY-MM-DD format`)
    .transform((value, ctx) => {
        const date = value.length === 7 ? `${value}-01` : value
        const parsed = new Date(`${date}T00:00:00Z`)
        if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || date < '1900-01-01') {
            ctx.addIssue({ code: 'custom', message: `Enter a valid ${label.toLowerCase()}` })
            return z.NEVER
        }
        return date
    })

const experienceSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    customer_id: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string({ error: 'Customer ID is required' }).trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number)
    ),
    role_title: requiredText('Role', 100),
    organization_event: requiredText('Organization / Event', 150),
    start_date: monthOrDate('Start date'),
    end_date: z.preprocess(emptyToUndefined, monthOrDate('End date').optional()),
    is_current: z.preprocess(
        (value) => {
            const text = typeof value === 'string' ? value.trim().toLowerCase() : value
            if (text === undefined || text === '' || text === '0' || text === 'false' || text === 0 || text === false) return '0'
            if (text === '1' || text === 'true' || text === 1 || text === true) return '1'
            return text
        },
        z.enum(['0', '1'], { error: 'Is current must be 1 (currently performing here) or 0' })
    ),
    description: z.preprocess(
        emptyToUndefined,
        z.string().transform(cleanText).pipe(z.string().max(1000, 'Description must be 1000 characters or fewer')).optional()
    ),
}).superRefine((data, ctx) => {
    const today = new Date().toISOString().slice(0, 10)
    if (data.start_date > today) {
        ctx.addIssue({ code: 'custom', path: ['start_date'], message: 'Start date cannot be in the future' })
    }
    if (data.is_current === '1') return

    if (!data.end_date) {
        ctx.addIssue({ code: 'custom', path: ['end_date'], message: 'End date is required unless you currently perform here' })
    } else if (data.end_date < data.start_date) {
        ctx.addIssue({ code: 'custom', path: ['end_date'], message: 'End date cannot be before the start date' })
    } else if (data.end_date > today) {
        ctx.addIssue({ code: 'custom', path: ['end_date'], message: 'End date cannot be in the future' })
    }
})

const sendError = (res, status, message, field = null) => {
    return res.status(status).json({ success: false, message, field })
}

const sendBadRequest = (res, error) => {
    const issue = error.issues[0]
    const field = issue.path.length ? issue.path.join('.') : null
    return res.status(400).json({
        success: false,
        message: field ? withFieldName(fieldLabel(issue.path), issue.message) : issue.message,
        field,
    })
}

// Talent (customer type 1) only. Adds one experience entry to wl_customers_experience.
const saveExperience = async (req, res) => {
    const result = experienceSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data
    const isCurrent = data.is_current === '1'

    try {
        const customer = await experienceModel.findCustomer(data.customer_id)
        if (!customer) return sendError(res, 404, 'Account not found', 'customer_id')
        if (customer.customerType !== '1') {
            return sendError(res, 403, 'Experience can be added only for talent / artist accounts', 'customer_id')
        }
        if (customer.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.')
        if (customer.appId !== data.app_id || customer.deviceId !== data.device_id) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        const experience = {
            customerId: data.customer_id,
            roleTitle: data.role_title,
            organizationEvent: data.organization_event,
            startDate: data.start_date,
            endDate: isCurrent ? null : data.end_date,
            isCurrent: data.is_current,
            description: data.description ?? null,
        }

        const experienceId = await experienceModel.addExperience(experience)

        return res.status(201).json({
            success: true,
            message: 'Experience saved successfully',
            data: {
                id: experienceId,
                role_title: experience.roleTitle,
                organization_event: experience.organizationEvent,
                start_date: experience.startDate,
                end_date: experience.endDate,
                is_current: experience.isCurrent,
                description: experience.description,
            },
        })
    } catch (error) {
        const dbError = error.cause || error
        logger.error('Experience save failed', { code: dbError.code, message: dbError.message })

        const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
        if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
        return sendError(res, 500, 'Something went wrong. Please try again later.')
    }
}

module.exports = { saveExperience }
