const express = require('express')
const rateLimit = require('express-rate-limit')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getReportOptions, reportPost } = require('../../controllers/talent/postReport.controller')

const router = express.Router()

const reportLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many reports. Please try again later.', field: null },
})

// Talent and organization. Header: Authorization: Bearer <token>

// "Report post" sheet. FormData: app_id, device_id, customer_id, post_id
router.post('/post/report-options', parseFormData, requireValidDevice, requireLogin, getReportOptions)

// Submit. FormData: app_id, device_id, customer_id, post_id, reason_id (from report-options), details (optional)
router.post('/post/report', reportLimiter, parseFormData, requireValidDevice, requireLogin, reportPost)

module.exports = router
