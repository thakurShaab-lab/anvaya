const { z } = require('zod')
const logger = require('../../utils/logger')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { appId, deviceId } = require('../talent/register.validation')
const masterDataModel = require('../../models/organization/masterData.model')

const { MASTER_LIST_NAMES } = masterDataModel

// lists: comma-separated list names, e.g. "languages,specializations". "" or not sent = all lists.
const masterDataSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    customer_id: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string({ error: 'Customer ID is required' }).trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number)
    ),
    lists: z.string().trim().optional().transform((value, ctx) => {
        if (!value) return MASTER_LIST_NAMES
        const names = [...new Set(value.split(',').map((name) => name.trim().toLowerCase()).filter(Boolean))]
        const unknown = names.filter((name) => !MASTER_LIST_NAMES.includes(name))
        if (unknown.length) {
            ctx.addIssue({ code: 'custom', message: `Unknown list: ${unknown.join(', ')}. Available: ${MASTER_LIST_NAMES.join(', ')}` })
            return z.NEVER
        }
        return names
    }),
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

// Common for talent and organization. Returns { <list name>: [{ id, name, ...extra }] } for each list asked for.
const getMasterData = async (req, res) => {
    const result = masterDataSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const { customer_id: customerId, app_id: appIdValue, device_id: deviceIdValue, lists: listNames } = result.data

    try {
        const customer = await masterDataModel.findCustomer(customerId)
        if (!customer) return sendError(res, 404, 'Account not found', 'customer_id')
        if (customer.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.')
        if (customer.appId !== String(appIdValue).trim() || customer.deviceId !== String(deviceIdValue).trim()) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        const lists = await Promise.all(listNames.map((name) => masterDataModel.findMasterList(name, customerId)))

        return res.status(200).json({
            success: true,
            message: 'Master data fetched successfully',
            data: Object.fromEntries(listNames.map((name, index) => [name, lists[index]])),
        })
    } catch (error) {
        const dbError = error.cause || error
        logger.error('Master data fetch failed', { code: dbError.code, message: dbError.message })

        const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
        return res.status(dbUnavailable ? 503 : 500).json({
            success: false,
            message: dbUnavailable
                ? 'Service is temporarily unavailable. Please try again shortly.'
                : 'Something went wrong. Please try again later.',
            field: null,
        })
    }
}

module.exports = { getMasterData }
