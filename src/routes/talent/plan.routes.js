const express = require('express')
const rateLimit = require('express-rate-limit')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getPlans, comparePlans, purchasePlan, getCurrentPlan } = require('../../controllers/talent/plan.controller')

const router = express.Router()

const purchaseLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many payment attempts. Please try again later.', field: null },
})

// Talent and organization. Header: Authorization: Bearer <token>

// "Choose Your Plan". FormData: app_id, device_id, customer_id
router.post('/plans', parseFormData, requireValidDevice, requireLogin, getPlans)

// "Compare Plans". FormData: app_id, device_id, customer_id, billing_period (optional, e.g. "12m")
router.post('/plans/compare', parseFormData, requireValidDevice, requireLogin, comparePlans)

// "Upgrade Now" / "Choose Plan". FormData: app_id, device_id, customer_id, plan_id, payment_method, upi_id (UPI only)
router.post('/plan/purchase', purchaseLimiter, parseFormData, requireValidDevice, requireLogin, purchasePlan)

// Plan welcome screen after purchase / "My Plan". FormData: app_id, device_id, customer_id
router.post('/plan/current', parseFormData, requireValidDevice, requireLogin, getCurrentPlan)

module.exports = router
