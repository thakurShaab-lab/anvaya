const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getTalentProfile, setFollow } = require('../../controllers/talent/profile.controller')

const router = express.Router()

// Talent (customer type 1) visiting another talent's profile, after login (Authorization: Bearer <token>).
// FormData: app_id, device_id, customer_id (logged-in talent), talent_id (optional: profile owner; not sent = own profile)
router.post('/talent/profile', parseFormData, requireValidDevice, requireLogin, getTalentProfile)
// Follow / unfollow: same fields + is_following (1 = follow, 0 = unfollow)
router.post('/talent/follow', parseFormData, requireValidDevice, requireLogin, setFollow)

module.exports = router
