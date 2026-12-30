const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const privacy = require('../../controllers/talent/privacy.controller')

const router = express.Router()

const auth = [parseFormData, requireValidDevice, requireLogin]

// Talent and organization after login (Authorization: Bearer <token>). Every request: app_id, device_id, customer_id.

// Privacy screen
router.post('/privacy', ...auth, privacy.getPrivacySettings)
// Save: profile_visibility (everyone | organizations | only_me) and / or any toggle by its key from wl_privacy_options
// (public_profile, show_age, ... = 1 / 0); settings not sent are kept
router.post('/privacy/update', ...auth, privacy.updatePrivacySettings)

module.exports = router
