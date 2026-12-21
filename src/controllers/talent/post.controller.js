const fs = require('fs/promises')
const path = require('path')
const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { resolveMediaUrl, resolveImageUrl } = require('../../utils/mediaUrl')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { appId, deviceId, idList, cleanText } = require('./register.validation')
const { PORTFOLIO_MEDIA_DIR, MEDIA_FIELDS } = require('./portfolioMedia.controller')
const postModel = require('../../models/talent/post.model')

// media_type of each file: 0 = image, 1 = video (same checks and limits as portfolio photos / videos)
const MEDIA_TYPES = {
    0: { ...MEDIA_FIELDS.photos, name: 'image' },
    1: { ...MEDIA_FIELDS.videos, name: 'video' },
}
const MAX_FILES = MEDIA_TYPES[0].limit + MEDIA_TYPES[1].limit
const MAX_CATEGORIES = 3
const VISIBILITY = ['public', 'followers_only', 'only_me']

const blankToUndefined = (value) => (value === '' || value === null ? undefined : value)

const optionalText = (label, max) => z.preprocess(
    blankToUndefined,
    z.string().transform((value) => cleanText(value) || null)
        .pipe(z.string().max(max, `${label} must be ${max} characters or less`).nullable())
        .optional()
        .transform((value) => value ?? null)
)

// "0,1,0", ["0","1"] or media_type[0], media_type[1] -> ['0', '1', '0']
const mediaTypeList = z.preprocess(
    (value) => {
        if (value === undefined || value === '') return undefined
        const list = Array.isArray(value) ? value : String(value).replace(/^\[|\]$/g, '').split(',')
        return list.map((item) => String(item).replace(/"/g, '').trim())
    },
    z.array(z.enum(['0', '1'], { error: 'Media type must be 0 (image) or 1 (video) for each file' })).optional()
)

// Every field is optional; a post needs a description or at least one photo / video (checked in the controller)
const postSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    customer_id: z.preprocess(
        (value) => blankToUndefined(typeof value === 'number' ? String(value) : value),
        z.string().trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number).optional()
    ),
    description: optionalText('Description', 2000),
    talent_category_ids: idList('Talent category IDs')
        .refine((ids) => !ids || ids.length <= MAX_CATEGORIES, `Pick up to ${MAX_CATEGORIES} categories`),
    location: optionalText('Location', 150),
    visibility: z.preprocess(
        (value) => blankToUndefined(value) ?? 'public',
        z.enum(VISIBILITY, { error: `Visibility must be one of: ${VISIBILITY.join(', ')}` })
    ),
    media_type: mediaTypeList,
})

const sendError = (res, status, message, field = null) => res.status(status).json({ success: false, message, field })

const sendBadRequest = (res, error) => {
    const issue = error.issues[0]
    const field = issue.path.length ? String(issue.path[0]) : null
    return res.status(400).json({
        success: false,
        message: field ? withFieldName(fieldLabel(issue.path), issue.message) : issue.message,
        field,
    })
}

const handleServerError = (res, error) => {
    const dbError = error.cause || error
    logger.error('Create post failed', { code: dbError.code, message: dbError.message })

    const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
    if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
    return sendError(res, 500, 'Something went wrong. Please try again later.')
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

const removeFile = async (filePath) => {
    try {
        await fs.unlink(filePath)
    } catch (error) {
        if (error.code !== 'ENOENT') logger.warn('Could not delete post media file', { code: error.code })
    }
}

// Each uploaded file -> { file, mediaType, extension } or { error } (type from media_type, or from the content)
const checkMediaFiles = async (files, mediaTypes) => {
    // One media type for several files applies to all of them (media_type: 0 with 3 images)
    if (mediaTypes?.length === 1 && files.length > 1) mediaTypes = files.map(() => mediaTypes[0])
    if (mediaTypes && mediaTypes.length !== files.length) {
        return { error: `Send one media type per file (${files.length} file${files.length === 1 ? '' : 's'}, ${mediaTypes.length} media type${mediaTypes.length === 1 ? '' : 's'})`, field: 'media_type' }
    }

    const checked = []
    for (const [index, file] of files.entries()) {
        const start = await readFileStart(file.path)
        if (!start) return { error: `File ${index + 1} is not a valid image or video`, field: 'media' }

        // Declared type, or the type found in the file content
        const mediaType = mediaTypes?.[index]
            ?? Object.keys(MEDIA_TYPES).find((type) => MEDIA_TYPES[type].detect(start))
        const settings = MEDIA_TYPES[mediaType]
        const extension = settings?.detect(start)
        if (!extension) {
            return {
                error: settings
                    ? `File ${index + 1} must be a valid ${settings.typesText} ${settings.name} (media type ${mediaType})`
                    : `File ${index + 1} must be an image (${MEDIA_TYPES[0].typesText}) or a video (${MEDIA_TYPES[1].typesText})`,
                field: 'media',
            }
        }
        if (file.size > settings.maxSizeMb * 1024 * 1024) {
            return { error: `Each ${settings.name} must be ${settings.maxSizeMb} MB or smaller`, field: 'media' }
        }
        checked.push({ file, mediaType, extension })
    }

    for (const [type, settings] of Object.entries(MEDIA_TYPES)) {
        const count = checked.filter((item) => item.mediaType === type).length
        if (count > settings.limit) return { error: `You can add up to ${settings.limit} ${settings.name}s to a post`, field: 'media' }
    }
    return { media: checked }
}

const postData = async (req, post, talent) => ({
    post_id: post.postId,
    author: {
        customer_id: talent.customerId,
        name: `${talent.firstName} ${talent.lastName || ''}`.trim(),
        profile_image: await resolveImageUrl(req, 'customers', talent.profileImage),
    },
    description: post.description,
    location: post.location,
    visibility: post.visibility,
    categories: post.categories.map((category) => ({ category_id: category.categoryId, category_name: category.categoryName })),
    media: await Promise.all(post.media.map(async (item) => ({
        id: item.id,
        media_type: Number(item.mediaType),
        file: item.fileName,
        // Images fall back to the "no image" picture; videos stay empty when missing
        url: item.mediaType === '0'
            ? await resolveImageUrl(req, PORTFOLIO_MEDIA_DIR, item.fileName)
            : await resolveMediaUrl(req, PORTFOLIO_MEDIA_DIR, item.fileName, null, env.staticFileBaseUrl),
    }))),
    created_at: post.createdAt,
})

// POST /post/create: a logged-in talent (customer type 1) creates a post with photos / videos, description,
// tagged categories, location and visibility. Files are saved in <UPLOAD_DIR>/portfolio_media; all or nothing.
// The route has already written each file to a temporary ".part" file there and removes it if not renamed.
const createPost = async (req, res) => {
    const savedPaths = []

    try {
        const result = postSchema.safeParse(req.body ?? {})
        if (!result.success) return sendBadRequest(res, result.error)
        const data = result.data

        const customerId = req.tokenCustomerId
        if (data.customer_id && data.customer_id !== customerId) return sendError(res, 403, 'You are not logged in to this account', 'customer_id')

        const files = req.files ?? []
        const checked = await checkMediaFiles(files, data.media_type)
        if (checked.error) return sendError(res, 400, checked.error, checked.field)
        if (!files.length && data.media_type?.length) return sendError(res, 400, 'Media type was sent without files', 'media_type')
        if (!files.length && !data.description) return sendError(res, 400, 'Write something or add a photo / video to post', 'description')

        const talent = await postModel.findTalent(customerId)
        if (!talent) return sendError(res, 404, 'Account not found', 'customer_id')
        if (talent.customerType !== '1') return sendError(res, 403, 'Only talent / artist accounts can create posts', 'customer_id')
        if (talent.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.', 'customer_id')
        if (talent.appId !== data.app_id || talent.deviceId !== data.device_id) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        const categoryIds = data.talent_category_ids ?? []
        if (categoryIds.length) {
            const active = await postModel.findActiveCategoryIds(categoryIds)
            const missing = categoryIds.find((categoryId) => !active.includes(categoryId))
            if (missing) return sendError(res, 400, `Category ${missing} is not available`, 'talent_category_ids')
        }

        // Keep the files: "<random>.part" -> "<random>.<real extension>"
        const media = []
        for (const { file, mediaType, extension } of checked.media) {
            const fileName = `${path.basename(file.path, '.part')}.${extension}`
            const finalPath = path.join(path.dirname(file.path), fileName)
            await fs.rename(file.path, finalPath)
            savedPaths.push(finalPath)
            media.push({ mediaType, fileName })
        }

        const postId = await postModel.createPost(customerId, {
            description: data.description,
            location: data.location,
            visibility: data.visibility,
        }, media, categoryIds)
        logger.info('Post created', { customerId, postId, media: media.length })

        return res.status(201).json({
            success: true,
            message: 'Post created successfully',
            data: await postData(req, await postModel.findPost(postId), talent),
        })
    } catch (error) {
        await Promise.all(savedPaths.map(removeFile))
        return handleServerError(res, error)
    }
}

module.exports = { MAX_FILES, MEDIA_TYPES, createPost }
