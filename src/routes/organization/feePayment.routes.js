const express = require('express')
const rateLimit = require('express-rate-limit')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { payRegistrationFee } = require('../../controllers/organization/feePayment.controller')

const router = express.Router()

const paymentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many attempts. Please try again after some time.' },
})

router.post('/pay-registration-fee', paymentLimiter, parseFormData, requireValidDevice, payRegistrationFee)

module.exports = router
