const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { listApplicants, updateApplicantStatus } = require('../../controllers/organization/applicant.controller')

const router = express.Router()

// Organization (customer type 2), after login (Authorization: Bearer <token>). FormData or JSON:
//   applicants:        app_id, device_id, customer_id, project_id, search, category_id, skill_id, min_age, max_age,
//                      state, city, status (applied | shortlisted | rejected), sort (score | newest), page, limit
//   applicant-status:  app_id, device_id, customer_id, project_id, application_id, status (shortlisted | rejected | applied)
router.post('/project/applicants', parseFormData, requireValidDevice, requireLogin, listApplicants)
router.post('/project/applicant-status', parseFormData, requireValidDevice, requireLogin, updateApplicantStatus)

module.exports = router
