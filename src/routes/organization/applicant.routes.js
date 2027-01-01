const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const {
    listApplicants,
    listAllApplicants,
    updateApplicantStatus,
    getRejectForm,
    rejectApplicant,
    getApplicantDetail,
    moveApplicantToNextRound,
    getResultsSummary,
    publishResults,
} = require('../../controllers/organization/applicant.controller')

const router = express.Router()

// Organization (customer type 2), after login (Authorization: Bearer <token>). FormData or JSON:
//   applicants:        app_id, device_id, customer_id, project_id, search, category_id, skill_id, min_age, max_age,
//                      state, city, status (applied | shortlisted | rejected), sort (score | newest), page, limit
//   applicant-status:  app_id, device_id, customer_id, project_id, application_id, status (shortlisted | rejected | applied)
router.post('/project/applicants', parseFormData, requireValidDevice, requireLogin, listApplicants)
// All applicants of the organization's projects. Every filter optional: project_id, search, category_id, skill_id,
// min_age, max_age, state, city, status, project_type (any | in_person | online | hybrid), audition_month (2026-11),
// deadline_days (7 | 14 | 30), free_only (1 / 0), sort (popularity | newest), page, limit
router.post('/applicants', parseFormData, requireValidDevice, requireLogin, listAllApplicants)
router.post('/project/applicant-status', parseFormData, requireValidDevice, requireLogin, updateApplicantStatus)

// Reject applicant popup (reasons from wl_reject_reasons, active only): app_id, device_id, customer_id, project_id, application_id
router.post('/project/applicant/reject-form', parseFormData, requireValidDevice, requireLogin, getRejectForm)
// Reject: same fields + reason_id, note (optional, up to 500 characters); the reason is shared with the applicant
router.post('/project/applicant/reject', parseFormData, requireValidDevice, requireLogin, rejectApplicant)

// Applicant detail (header, Profile, Portfolio, Application, Documents, Media): app_id, device_id, customer_id, project_id, application_id
router.post('/project/applicant/details', parseFormData, requireValidDevice, requireLogin, getApplicantDetail)
// Move to Next Round: same fields; schedules the project's next audition round for the applicant and notifies them
router.post('/project/applicant/next-round', parseFormData, requireValidDevice, requireLogin, moveApplicantToNextRound)

// Publish results popup (winner, selected count, participants to notify): app_id, device_id, customer_id, project_id
router.post('/project/results/summary', parseFormData, requireValidDevice, requireLogin, getResultsSummary)
// Publish: same fields; results become visible to talents and every participant is notified
router.post('/project/results/publish', parseFormData, requireValidDevice, requireLogin, publishResults)

module.exports = router
