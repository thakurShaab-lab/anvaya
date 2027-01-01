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
    getResultCandidates,
    updateResults,
    notifyResults,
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

// Results screen / Publish results popup (winner, runner-up, selected, shortlisted, participants): app_id, device_id, customer_id, project_id
router.post('/project/results/summary', parseFormData, requireValidDevice, requireLogin, getResultsSummary)
// "Edit" list: shortlisted and selected applicants. Same fields
router.post('/project/results/candidates', parseFormData, requireValidDevice, requireLogin, getResultCandidates)
// Save winner_application_id, runner_up_application_id, selected_application_ids (all optional)
router.post('/project/results/update', parseFormData, requireValidDevice, requireLogin, updateResults)
// Publish: same fields + notify (1 = notify every participant, default; 0 = don't)
router.post('/project/results/publish', parseFormData, requireValidDevice, requireLogin, publishResults)
// "Notify" button (after publishing): sends every participant their result again
router.post('/project/results/notify', parseFormData, requireValidDevice, requireLogin, notifyResults)

module.exports = router
