const { z } = require('zod')
const logger = require('../../utils/logger')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { checkCustomer } = require('./notification.controller')
const privacyModel = require('../../models/privacy.model')

const { choice, baseFields } = fields

// "Profile visibility" options
const VISIBILITY_OPTIONS = [
    { value: 'everyone', label: 'Everyone' },
    { value: 'organizations', label: 'Organizations' },
    { value: 'only_me', label: 'Only me' },
]
const DEFAULT_VISIBILITY = 'everyone'

const getSchema = z.strictObject({ ...baseFields })
// The toggles are rows of wl_privacy_options: their keys (option_key) are checked against the table after parsing
const updateSchema = z.object({
    ...baseFields,
    profile_visibility: z.preprocess(
        (value) => (value === '' || value === null ? undefined : value),
        choice('Profile visibility', VISIBILITY_OPTIONS.map((option) => option.value)).optional()
    ),
})
const BASE_KEYS = ['app_id', 'device_id', 'customer_id', 'profile_visibility']

// '1' / 'true' -> '1', '0' / 'false' -> '0', '' -> not changed, anything else -> null (invalid)
const toggleValue = (value) => {
    const text = String(value ?? '').trim().toLowerCase()
    if (text === '') return undefined
    if (text === '1' || text === 'true') return '1'
    if (text === '0' || text === 'false') return '0'
    return null
}

const isEnabled = (option) => (option.savedValue ?? option.defaultValue) === '1'

// The screen: visibility and the toggles (from wl_privacy_options, with the customer's values)
const settingsData = (settings, options) => ({
    profile_visibility: settings?.profileVisibility ?? DEFAULT_VISIBILITY,
    visibility_options: VISIBILITY_OPTIONS,
    // Every toggle as option_key: true / false (send the same keys with 1 / 0 to /privacy/update) ...
    ...Object.fromEntries(options.map((option) => [option.optionKey, isEnabled(option)])),
    // ... and as the screen list
    settings: options.map((option) => ({
        option_id: option.optionId,
        key: option.optionKey,
        title: option.title,
        subtitle: option.subtitle,
        is_enabled: isEnabled(option),
    })),
    updated_at: settings?.updatedAt ?? null,
})

const loadSettings = async (customerId) => {
    const [settings, options] = await Promise.all([
        privacyModel.findSettings(customerId),
        privacyModel.listOptions(customerId),
    ])
    return settingsData(settings, options)
}

// POST /privacy: the Privacy screen
const getPrivacySettings = async (req, res) => {
    const result = getSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        if (!(await checkCustomer(req, res, result.data))) return undefined
        return res.status(200).json({
            success: true,
            message: 'Privacy settings fetched successfully',
            data: await loadSettings(result.data.customer_id),
        })
    } catch (error) {
        return handleServerError(res, error, 'Privacy settings fetch')
    }
}

// POST /privacy/update: profile_visibility and / or any toggle by its key (1 / 0); settings not sent are kept
const updatePrivacySettings = async (req, res) => {
    const body = req.body ?? {}
    const result = updateSchema.safeParse(body)
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await checkCustomer(req, res, data))) return undefined

        const options = await privacyModel.listOptions(data.customer_id)
        const optionByKey = new Map(options.map((option) => [option.optionKey, option]))
        const changes = []
        for (const [key, value] of Object.entries(body)) {
            if (BASE_KEYS.includes(key)) continue
            const option = optionByKey.get(key)
            if (!option) return sendError(res, 400, `Unknown privacy setting: ${key}`, key)
            const enabled = toggleValue(value)
            if (enabled === null) return sendError(res, 400, `${option.title} must be 1 or 0`, key)
            if (enabled !== undefined) changes.push({ optionId: option.optionId, isEnabled: enabled })
        }
        if (!data.profile_visibility && !changes.length) {
            return sendError(res, 400, 'Send profile_visibility or a setting to change', 'profile_visibility')
        }

        await privacyModel.saveSettings(data.customer_id, { visibility: data.profile_visibility, options: changes })
        logger.info('Privacy settings updated', { customerId: data.customer_id, visibility: Boolean(data.profile_visibility), options: changes.length })
        return res.status(200).json({ success: true, message: 'Privacy settings updated', data: await loadSettings(data.customer_id) })
    } catch (error) {
        return handleServerError(res, error, 'Privacy settings update')
    }
}

module.exports = { getPrivacySettings, updatePrivacySettings }
