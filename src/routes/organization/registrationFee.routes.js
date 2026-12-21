const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { getRegistrationFee } = require('../../controllers/organization/registrationFee.controller')

const router = express.Router()

router.post('/registration-fee', parseFormData, requireValidDevice, getRegistrationFee)

module.exports = router
