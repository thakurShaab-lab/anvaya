const express = require('express')
const multer = require('multer')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { saveAchievement, listAchievements } = require('../../controllers/talent/achievement.controller')

const router = express.Router()

const ALLOWED_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic']

// Certificate: one image or PDF, max 5 MB, in the "attachment" field. The content is checked again in the controller.
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
        if (!ALLOWED_TYPES.includes(file.mimetype.toLowerCase())) {
            return cb(new Error('Certificate must be a PDF, JPG, PNG, WEBP or HEIC file'))
        }
        cb(null, true)
    },
})

const uploadAttachment = (req, res, next) => {
    upload.single('attachment')(req, res, (error) => {
        if (!error) return next()

        let message = error.message
        if (error.code === 'LIMIT_FILE_SIZE') message = 'Certificate must be 5 MB or smaller'
        else if (error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT') {
            message = 'Only one certificate can be uploaded, in the attachment field'
        } else if (error instanceof multer.MulterError) message = 'Invalid form data'

        return res.status(400).json({ success: false, message, field: 'attachment' })
    })
}

// Talent only. FormData: app_id, device_id, customer_id, title, awarded_by, year, attachment (optional file)
router.post('/achievement', uploadAttachment, requireValidDevice, saveAchievement)

// Talent only. "Achievements" screen (achievement cards + certificates). FormData: app_id, device_id, customer_id
router.post('/achievements', parseFormData, requireValidDevice, listAchievements)

module.exports = router
