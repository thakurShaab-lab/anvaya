const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getTalentProfile, setFollow, getProfileMenu, getProfileQr, deleteAccount } = require('../../controllers/talent/profile.controller')

const router = express.Router()

// Talent (customer type 1) visiting another talent's profile, after login (Authorization: Bearer <token>).
// FormData: app_id, device_id, customer_id (logged-in talent), talent_id (optional: profile owner; not sent = own profile)
router.post('/talent/profile', parseFormData, requireValidDevice, requireLogin, getTalentProfile)
// Follow / unfollow: same fields + is_following (1 = follow, 0 = unfollow)
router.post('/talent/follow', parseFormData, requireValidDevice, requireLogin, setFollow)

// My Profile screen (logged-in talent): header, plan badge, profile completion, menu counts. FormData: app_id, device_id, customer_id
router.post('/profile/menu', parseFormData, requireValidDevice, requireLogin, getProfileMenu)
// Profile QR card: share link for the QR code / Share Profile. FormData: app_id, device_id, customer_id
router.post('/profile/qr', parseFormData, requireValidDevice, requireLogin, getProfileQr)

// Delete Account (talent and organization): sets status 2 in wl_customers. FormData: app_id, device_id, customer_id
router.post('/account/delete', parseFormData, requireValidDevice, requireLogin, deleteAccount)

module.exports = router
