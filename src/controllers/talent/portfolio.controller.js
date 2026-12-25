const path = require('path')
const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { resolveMediaUrl, resolveImageUrl } = require('../../utils/mediaUrl')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { appId, deviceId } = require('./register.validation')
const { findCustomer } = require('../../models/talent/experience.model')
const portfolioModel = require('../../models/talent/portfolio.model')
const { PORTFOLIO_MEDIA_DIR, MEDIA_FIELDS } = require('./portfolioMedia.controller')
const { PLATFORMS } = require('./socialLinks.controller')

const portfolioSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    customer_id: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string({ error: 'Customer ID is required' }).trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number)
    ),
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

const fileType = (filename) => (path.extname(filename).toLowerCase() === '.pdf' ? 'pdf' : 'image')
const mediaUrl = (req, filename) => resolveMediaUrl(req, PORTFOLIO_MEDIA_DIR, filename, null, env.staticFileBaseUrl)

// Talent (customer type 1) only. Everything on the "Build Your Portfolio" screen in one response.
const getPortfolio = async (req, res) => {
    const result = portfolioSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const { customer_id: customerId, app_id: requestAppId, device_id: requestDeviceId } = result.data

    try {
        const customer = await findCustomer(customerId)
        if (!customer) return sendError(res, 404, 'Account not found', 'customer_id')
        if (customer.customerType !== '1') {
            return sendError(res, 403, 'Portfolio is only for talent / artist accounts', 'customer_id')
        }
        if (customer.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.')
        if (customer.appId !== requestAppId || customer.deviceId !== requestDeviceId) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        const [portfolio, media, achievements] = await Promise.all([
            portfolioModel.findPortfolio(customerId),
            portfolioModel.findPortfolioMedia(customerId),
            portfolioModel.findAchievements(customerId),
        ])

        const [photos, videos, certifications, achievementItems] = await Promise.all([
            Promise.all(media.filter((item) => item.image).map(async (item) => ({
                id: item.id, file: item.image, url: await resolveImageUrl(req, PORTFOLIO_MEDIA_DIR, item.image),
            }))),
            Promise.all(media.filter((item) => item.video).map(async (item) => ({
                id: item.id, file: item.video, url: await mediaUrl(req, item.video),
            }))),
            Promise.all(media.filter((item) => item.document).map(async (item) => ({
                id: item.id, file: item.document, file_type: fileType(item.document), url: await mediaUrl(req, item.document),
            }))),
            Promise.all(achievements.map(async (item) => ({
                id: item.id,
                title: item.title,
                awarded_by: item.awardedBy,
                description: item.description || null,
                year: item.year,
                attachment: item.attachment || null,
                attachment_type: item.attachment ? fileType(item.attachment) : null,
                attachment_url: await mediaUrl(req, item.attachment),
            }))),
        ])

        const links = Object.fromEntries(Object.entries(PLATFORMS).map(([field, platform]) => [field, portfolio?.[platform.column] || null]))

        return res.status(200).json({
            success: true,
            message: 'Portfolio fetched successfully',
            data: {
                portfolio_id: portfolio?.portfolioId ?? null,
                photos: { uploaded_count: photos.length, max_count: MEDIA_FIELDS.photos.limit, items: photos },
                videos: { uploaded_count: videos.length, max_count: MEDIA_FIELDS.videos.limit, items: videos },
                youtube_link: links.youtube,
                achievements: { count: achievementItems.length, items: achievementItems },
                certifications: { count: certifications.length, items: certifications },
                social_links: {
                    ...links,
                    // Names of the platforms that have a link, e.g. ["Instagram"]
                    added: Object.entries(PLATFORMS).filter(([field]) => links[field]).map(([, platform]) => platform.label),
                },
            },
        })
    } catch (error) {
        const dbError = error.cause || error
        logger.error('Portfolio fetch failed', { code: dbError.code, message: dbError.message })

        const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
        if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
        return sendError(res, 500, 'Something went wrong. Please try again later.')
    }
}

module.exports = { getPortfolio }
