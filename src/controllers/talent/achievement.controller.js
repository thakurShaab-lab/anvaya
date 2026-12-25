const crypto = require('crypto')
const fs = require('fs/promises')
const path = require('path')
const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { resolveMediaUrl } = require('../../utils/mediaUrl')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { appId, deviceId, cleanText } = require('./register.validation')
const { findCustomer } = require('../../models/talent/experience.model')
const achievementModel = require('../../models/talent/achievement.model')

const ACHIEVEMENT_DIR = 'portfolio_media'
const attachmentPath = (filename) => path.join(env.uploadDir, ACHIEVEMENT_DIR, filename)

const requiredText = (label, max) => z.string({ error: `${label} is required` })
    .transform(cleanText)
    .pipe(z.string().min(1, `${label} is required`).max(max, `${label} must be ${max} characters or fewer`))

const achievementSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    customer_id: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string({ error: 'Customer ID is required' }).trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number)
    ),
    title: requiredText('Title', 100),
    awarded_by: requiredText('Awarded by', 150),
    description: z.string({ error: 'Description is required' }).trim().max(1000, 'Description must be 1000 characters or fewer').optional(),
    year: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string({ error: 'Year is required' }).trim()
            .regex(/^\d{4}$/, 'Year must be a 4-digit year, e.g. 2025')
            .refine((value) => Number(value) >= 1900 && Number(value) <= new Date().getFullYear(), 'Enter a valid year (not in the future)')
    ),
    // The certificate must come as a file; an empty text value is ignored
    attachment: z.preprocess(
        (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
        z.never({ error: 'Certificate must be uploaded as a file' }).optional()
    ),
})

const listSchema = achievementSchema.pick({ app_id: true, device_id: true, customer_id: true })

// Checks the real file content, not only the name / mime type sent by the client
const detectAttachmentType = (buffer) => {
    if (!buffer || buffer.length < 12) return null
    if (buffer.toString('ascii', 0, 5) === '%PDF-') return 'pdf'
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
    if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
    if (buffer.toString('ascii', 4, 8) === 'ftyp'
        && ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heim', 'heis'].includes(buffer.toString('ascii', 8, 12))) return 'heic'
    return null
}

const saveAttachment = async (buffer, extension) => {
    const filename = `${crypto.randomBytes(16).toString('hex')}.${extension}`
    await fs.mkdir(path.join(env.uploadDir, ACHIEVEMENT_DIR), { recursive: true })
    await fs.writeFile(attachmentPath(filename), buffer, { flag: 'wx' })
    return filename
}

const deleteAttachment = async (filename) => {
    try {
        await fs.unlink(attachmentPath(filename))
    } catch (error) {
        if (error.code !== 'ENOENT') logger.warn('Could not delete achievement attachment', { code: error.code })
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

// Talent (customer type 1) only. Adds one achievement to wl_customers_achievement, with an optional
// certificate (image or PDF) saved in <UPLOAD_DIR>/portfolio_media and in wl_portfolio_media (achievement_document).
const saveAchievement = async (req, res) => {
    const result = achievementSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data
    const fileType = req.file ? detectAttachmentType(req.file.buffer) : null
    if (req.file && !fileType) {
        return sendError(res, 400, 'Certificate must be a valid PDF, JPG, PNG, WEBP or HEIC file', 'attachment')
    }

    let attachment = null

    try {
        const customer = await findCustomer(data.customer_id)
        if (!customer) return sendError(res, 404, 'Account not found', 'customer_id')
        if (customer.customerType !== '1') {
            return sendError(res, 403, 'Achievements can be added only for talent / artist accounts', 'customer_id')
        }
        if (customer.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.')
        if (customer.appId !== data.app_id || customer.deviceId !== data.device_id) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        if (req.file) attachment = await saveAttachment(req.file.buffer, fileType)

        const achievementId = await achievementModel.addAchievement({
            customerId: data.customer_id,
            title: data.title,
            awardedBy: data.awarded_by,
            description: data.description,
            year: data.year,
            attachment,
        })

        return res.status(201).json({
            success: true,
            message: 'Achievement saved successfully',
            data: {
                id: achievementId,
                title: data.title,
                awarded_by: data.awarded_by,
                description: data.description,
                year: data.year,
                attachment,
                attachment_type: attachment ? (fileType === 'pdf' ? 'pdf' : 'image') : null,
                attachment_url: await resolveMediaUrl(req, ACHIEVEMENT_DIR, attachment, null, env.staticFileBaseUrl),
            },
        })
    } catch (error) {
        if (attachment) await deleteAttachment(attachment)

        const dbError = error.cause || error
        logger.error('Achievement save failed', { code: dbError.code, message: dbError.message })

        const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
        if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
        return sendError(res, 500, 'Something went wrong. Please try again later.')
    }
}

const isPdf = (filename) => path.extname(filename).toLowerCase() === '.pdf'

// Page count of a PDF saved on this server; null when the file is not here or cannot be read
const pdfPageCount = async (filename) => {
    try {
        const content = (await fs.readFile(attachmentPath(filename))).toString('latin1')
        const counts = [...content.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)]
            .map((match) => Number(match[1] || match[2]))
        const pages = counts.length ? Math.max(...counts) : (content.match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length
        return pages || null
    } catch {
        return null
    }
}

// Talent (customer type 1) only. "Achievements" screen: the achievement cards and the certificates
// (achievements that have an uploaded certificate file).
const listAchievements = async (req, res) => {
    const result = listSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data

    try {
        const customer = await findCustomer(data.customer_id)
        if (!customer) return sendError(res, 404, 'Account not found', 'customer_id')
        if (customer.customerType !== '1') {
            return sendError(res, 403, 'Achievements are only for talent / artist accounts', 'customer_id')
        }
        if (customer.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.')
        if (customer.appId !== data.app_id || customer.deviceId !== data.device_id) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        const achievements = await achievementModel.listAchievements(data.customer_id)

        const certificates = await Promise.all(achievements.filter((item) => item.attachment).map(async (item) => {
            const pdf = isPdf(item.attachment)
            return {
                achievement_id: item.id,
                title: item.title,
                issued_by: item.awardedBy,
                year: item.year,
                file: item.attachment,
                file_type: pdf ? 'pdf' : 'image',
                page_count: pdf ? await pdfPageCount(item.attachment) : null,
                url: await resolveMediaUrl(req, ACHIEVEMENT_DIR, item.attachment, null, env.staticFileBaseUrl),
            }
        }))

        return res.status(200).json({
            success: true,
            message: 'Achievements fetched successfully',
            data: {
                achievements: {
                    count: achievements.length,
                    items: achievements.map((item) => ({
                        id: item.id,
                        title: item.title,
                        awarded_by: item.awardedBy,
                        description: item.description || null,
                        year: item.year,
                        has_certificate: item.attachment ? 1 : 0,
                    })),
                },
                certificates: { count: certificates.length, items: certificates },
            },
        })
    } catch (error) {
        const dbError = error.cause || error
        logger.error('Achievements fetch failed', { code: dbError.code, message: dbError.message })

        const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
        if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
        return sendError(res, 500, 'Something went wrong. Please try again later.')
    }
}

module.exports = { ACHIEVEMENT_DIR, saveAchievement, listAchievements }
