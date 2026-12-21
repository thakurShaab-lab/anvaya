const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { getPortfolio } = require('../../controllers/talent/portfolio.controller')

const router = express.Router()

// Talent only. FormData: app_id, device_id, customer_id
router.post('/portfolio', parseFormData, requireValidDevice, getPortfolio)

module.exports = router
