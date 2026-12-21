const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getHomePage } = require('../../controllers/talent/home.controller')

const router = express.Router()

// Talent (customer type 1) home page, after login (Authorization: Bearer <token>). FormData: app_id, device_id, customer_id
router.post('/home', parseFormData, requireValidDevice, requireLogin, getHomePage)

module.exports = router
