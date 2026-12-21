const express = require('express')
const rateLimit = require('express-rate-limit')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { login, verifyLoginOtp, resendLoginOtp } = require('../../controllers/talent/login.controller')

const router = express.Router()

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, message: 'Too many requests. Please try again later.', field: null },
})

// Talent (customer type 1) and organization (customer type 2; only once activated by the admin). FormData:
//   login:            app_id, device_id, login_type (password | otp | google | apple), email_or_mobile, password,
//                     otp, id_token, remember_me  (fields the login type does not use: empty or not sent)
//                     login_type = otp only sends the OTP to the mobile number in email_or_mobile
//   login/verify-otp: app_id, device_id, mobile_number, otp, remember_me
//   login/resend-otp: app_id, device_id, mobile_number
router.post('/login', loginLimiter, parseFormData, requireValidDevice, login)
router.post('/login/verify-otp', loginLimiter, parseFormData, requireValidDevice, verifyLoginOtp)
router.post('/login/resend-otp', loginLimiter, parseFormData, requireValidDevice, resendLoginOtp)

module.exports = router
