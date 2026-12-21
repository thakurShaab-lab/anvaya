const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { saveSocialLinks } = require('../../controllers/talent/socialLinks.controller')

const router = express.Router()

// Talent only. FormData: app_id, device_id, customer_id, instagram, youtube, facebook, spotify, website
// (a link sent as "" is removed; a link not sent is kept)
router.post('/social-links', parseFormData, requireValidDevice, saveSocialLinks)

module.exports = router
