const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getOrganizationDetails } = require('../../controllers/talent/organization.controller')

const router = express.Router()

// Talent (customer type 1) Organization Profile, after login (Authorization: Bearer <token>).
// FormData: app_id, device_id, customer_id, organization_id, tab (about | opportunities | past_projects), page, limit
router.post('/organization/details', parseFormData, requireValidDevice, requireLogin, getOrganizationDetails)

module.exports = router
