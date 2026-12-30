const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const multer = require('multer')
const env = require('../config/env')

// One optional file in form field "field", streamed to uploads/<dir> as "<random>.part" (the form's text fields go to req.body).
// The controller checks req.file and renames it; a file still there when the response is sent (any rejection) is removed.
const singleUpload = ({ dir, field, maxSizeMb, label }) => {
    const upload = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => {
                const folder = path.join(env.uploadDir, dir)
                fs.mkdir(folder, { recursive: true }, (error) => cb(error, folder))
            },
            filename: (req, file, cb) => cb(null, `${crypto.randomBytes(16).toString('hex')}.part`),
        }),
        limits: { fileSize: maxSizeMb * 1024 * 1024, files: 1, fields: 20, fieldSize: 16 * 1024 },
    }).single(field)

    return (req, res, next) => {
        res.on('finish', () => {
            if (req.file) fs.unlink(req.file.path, () => {})
        })
        upload(req, res, (error) => {
            if (!error) return next()
            let message = 'Invalid form data'
            if (error.code === 'LIMIT_FILE_SIZE') message = `${label} must be ${maxSizeMb} MB or smaller`
            else if (error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT') message = `Send one file in the ${field} field`
            return res.status(400).json({ success: false, message, field: error.field ?? field })
        })
    }
}

module.exports = { singleUpload }
