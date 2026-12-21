const express = require('express')
const rateLimit = require('express-rate-limit')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { forgotPassword, resetPassword } = require('../../controllers/talent/password.controller')

const router = express.Router()

const passwordLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, message: 'Too many requests. Please try again later.', field: null },
})

// Talent only. FormData:
//   forgot-password: app_id, device_id, email_or_mobile          (call again for "Resend")
//   reset-password:  app_id, device_id, email_or_mobile, otp, new_password, confirm_password
router.post('/forgot-password', passwordLimiter, parseFormData, requireValidDevice, forgotPassword)
router.post('/reset-password', passwordLimiter, parseFormData, requireValidDevice, resetPassword)

module.exports = router
