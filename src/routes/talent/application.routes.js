const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const express = require('express')
const multer = require('multer')
const rateLimit = require('express-rate-limit')
const env = require('../../config/env')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const application = require('../../controllers/talent/application.controller')
const { getApplicationFee, payApplicationFee } = require('../../controllers/talent/applicationPayment.controller')

const router = express.Router()

// Files are streamed to disk as "<random>.part" in the applications folder; the controller checks each file
// (size per type, real content, video length) and renames it, or it is removed when the response is sent.
const uploadFields = (fieldNames) => {
    const upload = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => {
                const dir = path.join(env.uploadDir, application.APPLICATION_DIR)
                fs.mkdir(dir, { recursive: true }, (error) => cb(error, dir))
            },
            filename: (req, file, cb) => cb(null, `${crypto.randomBytes(16).toString('hex')}.part`),
        }),
        limits: { fileSize: application.LARGEST_FILE_MB * 1024 * 1024, fields: 20, fieldSize: 16 * 1024 },
    }).fields(fieldNames.map((name) => ({ name, maxCount: application.FILE_RULES[name].maxCount ?? 1 })))

    return (req, res, next) => {
        // Removes uploads that were not saved (any rejection, including the device / login checks)
        res.on('finish', () => {
            for (const files of Object.values(req.files ?? {})) {
                for (const file of files) fs.unlink(file.path, () => {})
            }
        })

        upload(req, res, (error) => {
            if (!error) return next()

            let message = 'Invalid form data'
            if (error.code === 'LIMIT_FILE_SIZE') message = `Each file must be ${application.LARGEST_FILE_MB} MB or smaller`
            else if (error.code === 'LIMIT_UNEXPECTED_FILE') {
                const rule = application.FILE_RULES[error.field]
                message = rule && fieldNames.includes(error.field)
                    ? `You can upload up to ${rule.maxCount ?? 1} file(s) in ${error.field}`
                    : `Files can be sent only in: ${fieldNames.join(', ')}`
            }
            return res.status(400).json({ success: false, message, field: error.field ?? null })
        })
    }
}

// Talent (customer type 1) Apply for Audition, after login (Authorization: Bearer <token>).
// Every request: app_id, device_id, customer_id, project_id. Every response: the whole application (all 4 steps).

// Load the flow / any step / Review
router.post('/project/apply/form', parseFormData, requireValidDevice, requireLogin, application.getApplicationForm)
// Step 1 Details: full_name, category_id, age, location, phone, email (creates the draft)
router.post('/project/apply/details', parseFormData, requireValidDevice, requireLogin, application.saveDetails)
// Step 2 Documents: project_document_id + file "document" (PDF, JPG or PNG, up to 10 MB)
router.post('/project/apply/document', uploadFields(['document']), requireValidDevice, requireLogin, application.uploadDocument)
// Step 3 Media: files audition_photos (up to 5), intro_video (up to 60 s), performance_video; youtube_link
router.post('/project/apply/media', uploadFields(['audition_photos', 'intro_video', 'performance_video']), requireValidDevice, requireLogin, application.saveMedia)
// Remove an uploaded document / photo / video: application_file_id
router.post('/project/apply/remove-file', parseFormData, requireValidDevice, requireLogin, application.removeApplicationFile)
// Step 4 Submit Application
router.post('/project/apply', parseFormData, requireValidDevice, requireLogin, application.applyToProject)
// Application Submitted screen (free: after Submit; paid: after paying the fee)
router.post('/project/apply/submitted', parseFormData, requireValidDevice, requireLogin, application.getApplicationSubmitted)

const paymentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many attempts. Please try again after some time.', field: null },
})

// Application Fee screen (after Submit): app_id, device_id, customer_id, project_id
router.post('/project/apply/fee', parseFormData, requireValidDevice, requireLogin, getApplicationFee)
// Pay: same fields + payment_method (upi | card | net_banking), upi_id (UPI only)
router.post('/project/apply/pay', paymentLimiter, parseFormData, requireValidDevice, requireLogin, payApplicationFee)

module.exports = router
