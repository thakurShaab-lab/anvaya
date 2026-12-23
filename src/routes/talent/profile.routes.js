const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getTalentProfile, followTalent, unfollowTalent } = require('../../controllers/talent/profile.controller')

const router = express.Router()

// Talent (customer type 1) visiting another talent's profile, after login (Authorization: Bearer <token>).
// FormData: app_id, device_id, customer_id (logged-in talent), talent_id (profile owner)
router.post('/talent/profile', parseFormData, requireValidDevice, requireLogin, getTalentProfile)
router.post('/talent/follow', parseFormData, requireValidDevice, requireLogin, followTalent)
router.post('/talent/unfollow', parseFormData, requireValidDevice, requireLogin, unfollowTalent)

module.exports = router
