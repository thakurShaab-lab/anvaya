const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getOrganizationHome } = require('../../controllers/organization/home.controller')

const router = express.Router()

// Organization home page. Header: Authorization: Bearer <token>. FormData: app_id, device_id, customer_id
router.post('/organization/home', parseFormData, requireValidDevice, requireLogin, getOrganizationHome)

module.exports = router
