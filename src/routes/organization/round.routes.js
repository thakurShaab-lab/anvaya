const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const round = require('../../controllers/organization/round.controller')

const router = express.Router()

// Organization (customer type 2), after login (Authorization: Bearer <token>). Every request: app_id, device_id, customer_id.
// Lists (judge_ids, application_ids): [1,2], "[1,2]" or "1,2"

// Add judges sheet: tab (panel | verified | invited), search; project_id + round_number (optional) mark the round's judges
router.post('/judges', parseFormData, requireValidDevice, requireLogin, round.listJudges)
// Invite judge by email: name, email, mobile, expertise; project_id + round_number (optional) also add them to the round
router.post('/judges/invite', parseFormData, requireValidDevice, requireLogin, round.inviteJudge)
// "Add 3 Judges": project_id, round_number, judge_ids (the checked judges become the round's judges)
router.post('/project/round/judges', parseFormData, requireValidDevice, requireLogin, round.setRoundJudges)
// New Audition Round: project_id, round_name, round_date, start_time, mode (venue | online), venue, city, slots
// (Max Participants), duration_minutes, instructions, judge_ids
router.post('/project/round/create', parseFormData, requireValidDevice, requireLogin, round.createRound)
// Schedule Audition: project_id, round_number, application_ids (the selected applicants)
router.post('/project/applicants/schedule', parseFormData, requireValidDevice, requireLogin, round.scheduleAudition)

// Audition schedule: date (default today), project_id (optional), view (day | list)
router.post('/auditions/calendar', parseFormData, requireValidDevice, requireLogin, round.getAuditionCalendar)
// Reschedule sheet (3 days, available slots): project_id, round_number, application_id, date (optional)
router.post('/audition/reschedule-options', parseFormData, requireValidDevice, requireLogin, round.getRescheduleOptions)
// Reschedule (Confirm): project_id, round_number, application_id, slot_time (11:00 AM / 14:30), slot_date (optional)
router.post('/audition/reschedule', parseFormData, requireValidDevice, requireLogin, round.rescheduleAudition)
// Send / resend the audition slot to the applicant: project_id, round_number, application_id
router.post('/audition/notify', parseFormData, requireValidDevice, requireLogin, round.notifyAudition)

// Evaluation screen: project_id, round_number, application_id (optional: default the first applicant not evaluated yet)
router.post('/project/evaluation', parseFormData, requireValidDevice, requireLogin, round.getEvaluation)
// Submit Evaluation: project_id, round_number, application_id, skill, performance, presentation, creativity (0-10), remarks
router.post('/project/evaluation/submit', parseFormData, requireValidDevice, requireLogin, round.submitEvaluation)

module.exports = router
