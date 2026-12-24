const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { listOpportunities, getOpportunityDetails, saveOpportunity, listSavedOpportunities } = require('../../controllers/talent/opportunity.controller')

const router = express.Router()

// Talent (customer type 1) Explore Opportunities, after login (Authorization: Bearer <token>)
router.post('/opportunity/list', parseFormData, requireValidDevice, requireLogin, listOpportunities)
// Project Details screen. FormData: app_id, device_id, customer_id, project_id
router.post('/opportunity/details', parseFormData, requireValidDevice, requireLogin, getOpportunityDetails)
// Bookmark. FormData: app_id, device_id, customer_id, project_id, is_saved (1 = save, 0 = remove)
router.post('/opportunity/save', parseFormData, requireValidDevice, requireLogin, saveOpportunity)
// Saved screen. FormData: app_id, device_id, customer_id, page, limit
router.post('/opportunity/saved', parseFormData, requireValidDevice, requireLogin, listSavedOpportunities)

module.exports = router
