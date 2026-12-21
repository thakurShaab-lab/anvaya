const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { getMasterData } = require('../../controllers/organization/masterData.controller')

const router = express.Router()

// Common master data lists (FormData: app_id, device_id, optional lists = "languages,specializations")
router.post('/master-data', parseFormData, requireValidDevice, getMasterData)

module.exports = router
