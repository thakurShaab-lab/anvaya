const express = require('express')
const rateLimit = require('express-rate-limit')
const multer = require('multer')
const upload = require('../../utils/imageUpload')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { FILE_FIELDS, LOGO_MAX_MB, DOCUMENT_MAX_MB } = require('../../utils/organizationFiles')
const { register, verifyOtp, resendOtp, saveTalentProfile } = require('../../controllers/talent/register.controller')

const router = express.Router()

const registerLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many attempts. Please try again after some time.' },
})

// Organization files (logo, registration_document, verification_document): one file per field, optional.
// The controller checks the type and size of each file.
const registerUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: Math.max(LOGO_MAX_MB, DOCUMENT_MAX_MB) * 1024 * 1024, files: FILE_FIELDS.length },
}).fields(FILE_FIELDS.map((name) => ({ name, maxCount: 1 })))

const parseRegisterForm = (req, res, next) => {
    registerUpload(req, res, (error) => {
        if (!error) return next()

        let message = 'Invalid form data'
        if (error.code === 'LIMIT_FILE_SIZE') message = `Each file must be ${Math.max(LOGO_MAX_MB, DOCUMENT_MAX_MB)} MB or smaller`
        else if (error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT') {
            message = `Files can be sent only in ${FILE_FIELDS.join(', ')} (one file each)`
        }
        return res.status(400).json({ success: false, message, field: error.field ?? null })
    })
}

// No device check here: a new account's app_id / device_id is not in wl_customers yet
router.post('/register', registerLimiter, parseRegisterForm, register)
router.post('/verify-otp', registerLimiter, parseFormData, requireValidDevice, verifyOtp)
router.post('/resend-otp', registerLimiter, parseFormData, requireValidDevice, resendOtp)

const uploadProfileImage = (req, res, next) => {
    upload.single('profile_image')(req, res, (error) => {
        if (!error) return next()

        let message = error.message
        if (error.code === 'LIMIT_FILE_SIZE') message = 'Profile image must be 5 MB or smaller'
        else if (error.code === 'LIMIT_UNEXPECTED_FILE') message = 'Only one image can be uploaded, in the profile_image field'
        else if (error instanceof multer.MulterError) message = 'Invalid form data'

        return res.status(400).json({ success: false, message, field: 'profile_image' })
    })
}

router.post('/profile', registerLimiter, uploadProfileImage, requireValidDevice, saveTalentProfile)

module.exports = router