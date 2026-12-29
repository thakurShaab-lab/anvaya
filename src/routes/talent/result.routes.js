const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const result = require('../../controllers/talent/result.controller')

const router = express.Router()

// Talent (customer type 1) after login (Authorization: Bearer <token>). Every request: app_id, device_id, customer_id.

// Results: tab (latest | my_results | winners), page, limit
router.post('/results', parseFormData, requireValidDevice, requireLogin, result.listResults)
// Result of a project (selected / not selected): project_id
router.post('/result/details', parseFormData, requireValidDevice, requireLogin, result.getResultDetails)
// Shortlisted candidates of a project: project_id
router.post('/result/shortlisted', parseFormData, requireValidDevice, requireLogin, result.listShortlisted)
// Participation History: year, category_id (both optional)
router.post('/participation-history', parseFormData, requireValidDevice, requireLogin, result.getParticipationHistory)

module.exports = router
