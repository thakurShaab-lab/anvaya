const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const express = require('express')
const multer = require('multer')
const env = require('../../config/env')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { PORTFOLIO_MEDIA_DIR, MEDIA_FIELDS, uploadPortfolioMedia } = require('../../controllers/talent/portfolioMedia.controller')

const router = express.Router()

const largestFileMb = Math.max(...Object.values(MEDIA_FIELDS).map((item) => item.maxSizeMb))

// Files are streamed to disk (videos can be large) as "<random>.part" in the portfolio_media folder;
// the controller checks each file (size per type, real content) and renames them, or they are removed.
const upload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => {
            const dir = path.join(env.uploadDir, PORTFOLIO_MEDIA_DIR)
            fs.mkdir(dir, { recursive: true }, (error) => cb(error, dir))
        },
        filename: (req, file, cb) => cb(null, `${crypto.randomBytes(16).toString('hex')}.part`),
    }),
    limits: { fileSize: largestFileMb * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const settings = MEDIA_FIELDS[file.fieldname]
        if (settings && !settings.mimeTypes.includes(file.mimetype.toLowerCase())) {
            const error = new Error(`Each ${settings.type} must be a ${settings.typesText} file`)
            error.field = file.fieldname
            return cb(error)
        }
        cb(null, true)
    },
}).fields(Object.entries(MEDIA_FIELDS).map(([name, settings]) => ({ name, maxCount: settings.limit })))

const uploadFiles = (req, res, next) => {
    upload(req, res, (error) => {
        if (!error) return next()

        // multer removes the files it already wrote when it stops with an error
        let message = error.message
        if (error.code === 'LIMIT_FILE_SIZE') message = `Each file must be ${largestFileMb} MB or smaller`
        else if (error.code === 'LIMIT_UNEXPECTED_FILE') {
            message = MEDIA_FIELDS[error.field]
                ? `You can upload up to ${MEDIA_FIELDS[error.field].limit} ${error.field} at a time`
                : 'Send photos in the "photos" field and videos in the "videos" field'
        } else if (error instanceof multer.MulterError) message = 'Invalid form data'

        return res.status(400).json({ success: false, message, field: error.field ?? null })
    })
}

// Removes uploaded temporary files that were not saved (any rejection, including the device check)
const removeUploadsOnFinish = (req, res, next) => {
    res.on('finish', () => {
        for (const files of Object.values(req.files ?? {})) {
            for (const file of files) fs.unlink(file.path, () => {})
        }
    })
    next()
}

// Talent only. FormData: app_id, device_id, customer_id, photos (0-10 files), videos (0-5 files); at least one file
router.post('/portfolio-media', uploadFiles, removeUploadsOnFinish, requireValidDevice, uploadPortfolioMedia)

module.exports = router
