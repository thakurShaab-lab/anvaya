const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { applyToProject } = require('../../controllers/talent/application.controller')

const router = express.Router()

// Talent (customer type 1), after login (Authorization: Bearer <token>). FormData: app_id, device_id, customer_id, project_id
router.post('/project/apply', parseFormData, requireValidDevice, requireLogin, applyToProject)

module.exports = router
