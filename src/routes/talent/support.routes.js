const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getHelpSupport, getLegalPages } = require('../../controllers/talent/support.controller')

const router = express.Router()

// "Help & Support" (talent and organization). Header: Authorization: Bearer <token>
// FormData: app_id, device_id, customer_id, search (optional)
router.post('/help-support', parseFormData, requireValidDevice, requireLogin, getHelpSupport)

// "Legal & About" (common: talent, organization and before login; no token). FormData: app_id, device_id, page (terms | privacy | about)
router.post('/legal-pages', parseFormData, requireValidDevice, getLegalPages)

module.exports = router
