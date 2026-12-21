const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { saveExperience } = require('../../controllers/talent/experience.controller')

const router = express.Router()

// Talent only. FormData: app_id, device_id, customer_id, role_title, organization_event,
// start_date, end_date, is_current, description
router.post('/experience', parseFormData, requireValidDevice, saveExperience)

module.exports = router
