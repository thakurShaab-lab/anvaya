const fs = require('fs/promises')
const path = require('path')
const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { resolveMediaUrl, resolveImageUrl } = require('../../utils/mediaUrl')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { appId, deviceId } = require('./register.validation')
const { findCustomer } = require('../../models/talent/experience.model')
const portfolioMediaModel = require('../../models/talent/portfolioMedia.model')
const registerModel = require('../../models/talent/register.model')
const { progressData } = require('../../utils/registrationProgress')

const PORTFOLIO_MEDIA_DIR = 'portfolio_media'

const IMAGE_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heim', 'heis']
const MP4_BRANDS = ['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'M4VP', 'dash', 'mmp4', 'MSNV', 'XAVC', '3gp4', '3gp5', '3gp6']

// Checks the real file content, not only the name / mime type sent by the client
const detectImageType = (buffer) => {
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
    if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
    if (buffer.toString('ascii', 4, 8) === 'ftyp' && IMAGE_BRANDS.includes(buffer.toString('ascii', 8, 12))) return 'heic'
    return null
}

const detectVideoType = (buffer) => {
    if (buffer.toString('ascii', 4, 8) === 'ftyp') {
        const brand = buffer.toString('ascii', 8, 12)
        if (brand === 'qt  ') return 'mov'
        if (MP4_BRANDS.includes(brand)) return 'mp4'
    }
    if (buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'webm'
    return null
}

// Upload settings per form field. "limit" = most active files a talent can have ("3 of 10" on the screen).
const MEDIA_FIELDS = {
    photos: {
        type: 'photo',
        label: 'Photo',
        column: 'portfolioImage',
        limit: 10,
        maxSizeMb: 10,
        mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
        typesText: 'JPG, PNG, WEBP or HEIC',
        detect: detectImageType,
    },
    videos: {
        type: 'video',
        label: 'Video',
        column: 'portfolioVideo',
        limit: 5,
        maxSizeMb: 100,
        mimeTypes: ['video/mp4', 'video/quicktime', 'video/webm'],
        typesText: 'MP4, MOV or WEBM',
        detect: detectVideoType,
    },
}

const mediaSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    customer_id: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string({ error: 'Customer ID is required' }).trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number)
    ),
})

const removeFile = async (filePath) => {
    try {
        await fs.unlink(filePath)
    } catch (error) {
        if (error.code !== 'ENOENT') logger.warn('Could not delete portfolio media file', { code: error.code })
    }
}

const readFileStart = async (filePath) => {
    const handle = await fs.open(filePath, 'r')
    try {
        const buffer = Buffer.alloc(16)
        const { bytesRead } = await handle.read(buffer, 0, 16, 0)
        return bytesRead === 16 ? buffer : null
    } finally {
        await handle.close()
    }
}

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

// Talent (customer type 1) only. Photos and / or videos in one request; saved in <UPLOAD_DIR>/portfolio_media
// and in wl_portfolio_media (portfolio_image / portfolio_video). All files are saved, or none.
// The route has already written each upload to a temporary ".part" file in that folder and removes it if not renamed.
const uploadPortfolioMedia = async (req, res) => {
    const savedPaths = []

    try {
        const result = mediaSchema.safeParse(req.body ?? {})
        if (!result.success) return sendBadRequest(res, result.error)

        const uploads = Object.entries(MEDIA_FIELDS)
            .map(([field, settings]) => ({ field, settings, files: req.files?.[field] ?? [] }))
            .filter((upload) => upload.files.length)
        if (!uploads.length) return sendError(res, 400, 'Select at least one photo or video to upload', 'photos')

        // Check every file before saving anything
        for (const { field, settings, files } of uploads) {
            for (const file of files) {
                if (file.size > settings.maxSizeMb * 1024 * 1024) {
                    return sendError(res, 400, `Each ${settings.type} must be ${settings.maxSizeMb} MB or smaller`, field)
                }
                const start = await readFileStart(file.path)
                file.extension = start ? settings.detect(start) : null
                if (!file.extension) return sendError(res, 400, `Each ${settings.type} must be a valid ${settings.typesText} file`, field)
            }
        }

        const data = result.data
        const customer = await findCustomer(data.customer_id)
        if (!customer) return sendError(res, 404, 'Account not found', 'customer_id')
        if (customer.customerType !== '1') {
            return sendError(res, 403, 'Portfolio media can be added only for talent / artist accounts', 'customer_id')
        }
        if (customer.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.')
        if (customer.appId !== data.app_id || customer.deviceId !== data.device_id) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        // One group per media type (also types without files, so both counts are returned)
        const groups = []
        for (const [field, settings] of Object.entries(MEDIA_FIELDS)) {
            const files = req.files?.[field] ?? []
            const filenames = []
            for (const file of files) {
                const filename = `${path.basename(file.path, '.part')}.${file.extension}`
                const finalPath = path.join(path.dirname(file.path), filename)
                await fs.rename(file.path, finalPath)
                savedPaths.push(finalPath)
                filenames.push(filename)
            }
            groups.push({ column: settings.column, limit: settings.limit, filenames })
        }

        const saved = await portfolioMediaModel.addPortfolioMedia(data.customer_id, groups)
        if (saved.limitReached) {
            await Promise.all(savedPaths.map(removeFile))
            const [field, settings] = Object.entries(MEDIA_FIELDS).find(([, item]) => item.column === saved.limitReached)
            const left = Math.max(0, settings.limit - saved.existing)
            return sendError(
                res,
                409,
                `You can have up to ${settings.limit} ${field}. You can add ${left} more.`,
                field
            )
        }

        const media = []
        for (const { settings } of uploads) {
            const { filenames } = groups.find((group) => group.column === settings.column)
            for (const [index, filename] of filenames.entries()) {
                media.push({
                    id: saved.ids[settings.column][index],
                    media_type: settings.type,
                    file: filename,
                    // Photos fall back to the "no image" picture; videos stay empty when missing
                    url: settings.type === 'photo'
                        ? await resolveImageUrl(req, PORTFOLIO_MEDIA_DIR, filename)
                        : await resolveMediaUrl(req, PORTFOLIO_MEDIA_DIR, filename, null, env.staticFileBaseUrl),
                })
            }
        }

        logger.info('Portfolio media uploaded', { customerId: data.customer_id, files: media.length })

        // Registration step 4 (Build Your Portfolio) is done once the talent has a photo or video
        const progress = await registerModel.updateCompletedSteps(data.customer_id, (steps) => [...steps, 4])

        return res.status(201).json({
            success: true,
            message: 'Portfolio media uploaded successfully',
            data: {
                media,
                photos: { uploaded_count: saved.counts.portfolioImage, max_count: MEDIA_FIELDS.photos.limit },
                videos: { uploaded_count: saved.counts.portfolioVideo, max_count: MEDIA_FIELDS.videos.limit },
                ...progressData(progress),
            },
        })
    } catch (error) {
        await Promise.all(savedPaths.map(removeFile))

        const dbError = error.cause || error
        logger.error('Portfolio media upload failed', { code: dbError.code, message: dbError.message })

        const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
        if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
        return sendError(res, 500, 'Something went wrong. Please try again later.')
    }
}

module.exports = { PORTFOLIO_MEDIA_DIR, MEDIA_FIELDS, uploadPortfolioMedia }
