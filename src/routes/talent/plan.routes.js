const express = require('express')
const rateLimit = require('express-rate-limit')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getPlans, comparePlans, purchasePlan, getCurrentPlan, getPlanCheckout } = require('../../controllers/talent/plan.controller')

const router = express.Router()

const purchaseLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many payment attempts. Please try again later.', field: null },
})

// Coupon box: limits guessing coupon codes
const checkoutLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many attempts. Please try again later.', field: null },
})

// Talent and organization. Header: Authorization: Bearer <token>

// "Choose Your Plan". FormData: app_id, device_id, customer_id
router.post('/plans', parseFormData, requireValidDevice, requireLogin, getPlans)

// "Compare Plans". FormData: app_id, device_id, customer_id, billing_period (optional, e.g. "12m")
router.post('/plans/compare', parseFormData, requireValidDevice, requireLogin, comparePlans)

// "Upgrade Now" / "Choose Plan". FormData: app_id, device_id, customer_id, plan_id, payment_method, upi_id (UPI only)
router.post('/plan/purchase', purchaseLimiter, parseFormData, requireValidDevice, requireLogin, purchasePlan)

// Checkout order summary (plan, base price, coupon discount, GST, total).
// FormData: app_id, device_id, customer_id, plan_id, coupon_code (optional)
router.post('/plan/checkout', checkoutLimiter, parseFormData, requireValidDevice, requireLogin, getPlanCheckout)

// Plan welcome screen after purchase / "My Plan". FormData: app_id, device_id, customer_id
router.post('/plan/current', parseFormData, requireValidDevice, requireLogin, getCurrentPlan)

module.exports = router
