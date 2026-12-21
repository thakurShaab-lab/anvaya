const multer = require('multer')

const upload = multer({ limits: { fields: 20, fieldSize: 16 * 1024 } }).none()

const parseFormData = (req, res, next) => {
    upload(req, res, (error) => {
        if (!error) return next()

        const message = error.code === 'LIMIT_UNEXPECTED_FILE'
            ? 'Files are not accepted for this request'
            : 'Invalid form data'
        return res.status(400).json({ success: false, message, field: error.field || null })
    })
}

module.exports = { parseFormData }
