const { z } = require('zod')
const logger = require('../../utils/logger')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { appId, deviceId } = require('./register.validation')
const { findCustomer } = require('../../models/talent/experience.model')
const socialLinksModel = require('../../models/talent/socialLinks.model')

const isOnDomain = (hostname, domains) => domains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))

// Turns "youtube.com/@name" or "https://…" into a full https URL; null when it is not a valid web link
const toUrl = (value) => {
    if (/[\s<>"'`\\]/.test(value)) return null
    try {
        const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
        if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname)) return null
        return url.href
    } catch {
        return null
    }
}

// Each platform: accepted domains, and (optional) how a bare username / @handle becomes a profile URL
const PLATFORMS = {
    instagram: {
        column: 'instagramLink',
        label: 'Instagram',
        domains: ['instagram.com', 'instagr.am'],
        handle: { pattern: /^@?([A-Za-z0-9._]{1,30})$/, url: (name) => `https://www.instagram.com/${name}` },
    },
    youtube: {
        column: 'youtubeLink',
        label: 'YouTube',
        domains: ['youtube.com', 'youtu.be'],
        handle: { pattern: /^@([A-Za-z0-9._-]{3,30})$/, url: (name) => `https://www.youtube.com/@${name}` },
    },
    facebook: {
        column: 'facebookLink',
        label: 'Facebook',
        domains: ['facebook.com', 'fb.com', 'fb.me'],
        handle: { pattern: /^@?([A-Za-z0-9.]{5,50})$/, url: (name) => `https://www.facebook.com/${name}` },
    },
    spotify: {
        column: 'spotifyLink',
        label: 'Spotify',
        domains: ['spotify.com', 'spotify.link'],
    },
    website: {
        column: 'websiteLink',
        label: 'Website',
        domains: null, // any website
    },
}

// "" = remove the saved link, not sent = keep the saved link
const linkField = ({ label, domains, handle }) => z.string().trim().max(255, `${label} link must be 255 characters or fewer`)
    .transform((value, ctx) => {
        if (value === '') return null

        const handleMatch = handle && !value.includes('/') ? value.match(handle.pattern) : null
        if (handleMatch) return handle.url(handleMatch[1])

        const url = toUrl(value)
        const hostname = url ? new URL(url).hostname.toLowerCase() : ''
        if (!url || (domains && !isOnDomain(hostname, domains))) {
            ctx.addIssue({
                code: 'custom',
                message: !domains ? 'Enter a valid website link, e.g. yourname.com'
                    : handle ? `Enter a valid ${label} link or username` : `Enter a valid ${label} link`,
            })
            return z.NEVER
        }
        if (url.length > 255) {
            ctx.addIssue({ code: 'custom', message: `${label} link must be 255 characters or fewer` })
            return z.NEVER
        }
        return url
    })
    .optional()

const socialLinksSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    customer_id: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string({ error: 'Customer ID is required' }).trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number)
    ),
    ...Object.fromEntries(Object.entries(PLATFORMS).map(([field, platform]) => [field, linkField(platform)])),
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

// Talent (customer type 1) only. Saves the public social links in the customer's wl_portfolio row.
const saveSocialLinks = async (req, res) => {
    const result = socialLinksSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data

    try {
        const customer = await findCustomer(data.customer_id)
        if (!customer) return sendError(res, 404, 'Account not found', 'customer_id')
        if (customer.customerType !== '1') {
            return sendError(res, 403, 'Social links can be added only for talent / artist accounts', 'customer_id')
        }
        if (customer.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.')
        if (customer.appId !== data.app_id || customer.deviceId !== data.device_id) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        const links = {}
        for (const [field, platform] of Object.entries(PLATFORMS)) {
            if (data[field] !== undefined) links[platform.column] = data[field]
        }

        const saved = await socialLinksModel.saveSocialLinks(data.customer_id, links)

        return res.status(200).json({
            success: true,
            message: 'Social links saved successfully',
            data: Object.fromEntries(Object.entries(PLATFORMS).map(([field, platform]) => [field, saved[platform.column] || null])),
        })
    } catch (error) {
        const dbError = error.cause || error
        logger.error('Social links save failed', { code: dbError.code, message: dbError.message })

        const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
        if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
        return sendError(res, 500, 'Something went wrong. Please try again later.')
    }
}

module.exports = { PLATFORMS, toUrl, linkField, saveSocialLinks }
