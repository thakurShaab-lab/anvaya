const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const express = require('express')
const multer = require('multer')
const env = require('../../config/env')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { PORTFOLIO_MEDIA_DIR } = require('../../controllers/talent/portfolioMedia.controller')
const { MAX_FILES, MEDIA_TYPES, createPost } = require('../../controllers/talent/post.controller')

const router = express.Router()

const types = Object.values(MEDIA_TYPES)
const largestFileMb = Math.max(...types.map((type) => type.maxSizeMb))
const allowedMimeTypes = types.flatMap((type) => type.mimeTypes)

// Files (field "media", images and videos together) are streamed to disk as "<random>.part" in the portfolio_media
// folder; the controller checks each file's real content and size and renames it, or it is removed.
const upload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => {
            const dir = path.join(env.uploadDir, PORTFOLIO_MEDIA_DIR)
            fs.mkdir(dir, { recursive: true }, (error) => cb(error, dir))
        },
        filename: (req, file, cb) => cb(null, `${crypto.randomBytes(16).toString('hex')}.part`),
    }),
    limits: { fileSize: largestFileMb * 1024 * 1024, files: MAX_FILES, fields: 40, fieldSize: 16 * 1024 },
    fileFilter: (req, file, cb) => {
        if (!allowedMimeTypes.includes(file.mimetype.toLowerCase())) {
            const error = new Error(`Each file must be an image (${MEDIA_TYPES[0].typesText}) or a video (${MEDIA_TYPES[1].typesText})`)
            error.field = file.fieldname
            return cb(error)
        }
        cb(null, true)
    },
}).array('media', MAX_FILES)

const uploadMedia = (req, res, next) => {
    upload(req, res, (error) => {
        if (!error) return next()

        // multer removes the files it already wrote when it stops with an error
        let message = error.message
        if (error.code === 'LIMIT_FILE_SIZE') message = `Each file must be ${largestFileMb} MB or smaller`
        else if (error.code === 'LIMIT_FILE_COUNT') message = `You can add up to ${MAX_FILES} files to a post`
        else if (error.code === 'LIMIT_UNEXPECTED_FILE') message = 'Send photos and videos in the "media" field'
        else if (error instanceof multer.MulterError) message = 'Invalid form data'

        return res.status(400).json({ success: false, message, field: error.field ?? null })
    })
}

// Removes temporary files that were not saved (any rejection, including the device / login checks)
const removeUploadsOnFinish = (req, res, next) => {
    res.on('finish', () => {
        for (const file of req.files ?? []) fs.unlink(file.path, () => {})
    })
    next()
}

// Talent (customer type 1), after login (Authorization: Bearer <token>). FormData, all optional except app_id / device_id:
//   media (files: several photos and videos together, any order; the type of each file is found from its content),
//   description, talent_category_ids (e.g. 1,5,7; up to 3), location, visibility (public | followers_only | only_me),
//   customer_id (if sent, must be the logged-in talent)
router.post('/post/create', uploadMedia, removeUploadsOnFinish, requireValidDevice, requireLogin, createPost)

module.exports = router
