const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const notification = require('../../controllers/talent/notification.controller')

const router = express.Router()

const auth = [parseFormData, requireValidDevice, requireLogin]

// Talent and organization after login (Authorization: Bearer <token>). Every request: app_id, device_id, customer_id.

// Notifications screen: tab (all | opportunity | application | audition | result | plan), limit (default 20, max 50), cursor
router.post('/notifications', ...auth, notification.listNotifications)
// Mark one read: notification_id
router.post('/notification/read', ...auth, notification.readNotification)
// Mark all read: optional tab (default all)
router.post('/notifications/read-all', ...auth, notification.readAllNotifications)

module.exports = router
