const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const myApplication = require('../../controllers/talent/myApplication.controller')

const router = express.Router()

// Talent (customer type 1) after login (Authorization: Bearer <token>). Every request: app_id, device_id, customer_id.

// My Applications: status (all | applied | shortlisted | selected | rejected), page, limit
router.post('/applications', parseFormData, requireValidDevice, requireLogin, myApplication.listMyApplications)
// Application Status timeline: application_id
router.post('/application/status', parseFormData, requireValidDevice, requireLogin, myApplication.getApplicationStatus)
// Audition Rounds: application_id
router.post('/application/rounds', parseFormData, requireValidDevice, requireLogin, myApplication.getApplicationRounds)
// Audition Details: application_id, round_number (optional: the next scheduled round)
router.post('/application/audition-details', parseFormData, requireValidDevice, requireLogin, myApplication.getAuditionDetails)

// Audition slot: confirm, or request a reschedule. application_id, round_number, response (confirm | reschedule), note (optional)
router.post('/application/audition/respond', parseFormData, requireValidDevice, requireLogin, myApplication.respondToAudition)

module.exports = router
