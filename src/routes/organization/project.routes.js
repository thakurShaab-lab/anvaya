const express = require('express')
const multer = require('multer')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const project = require('../../controllers/organization/project.controller')

const router = express.Router()

// Step 1 only: one optional cover image; the controller checks type, width and 16:9
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: project.COVER_MAX_MB * 1024 * 1024, files: 1, fields: 20, fieldSize: 16 * 1024 },
}).single('cover_image')

const uploadCoverImage = (req, res, next) => {
    upload(req, res, (error) => {
        if (!error) return next()

        let message = 'Invalid form data'
        if (error.code === 'LIMIT_FILE_SIZE') message = `Cover image must be ${project.COVER_MAX_MB} MB or smaller`
        else if (error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT') message = 'Only one file can be sent, in cover_image'
        return res.status(400).json({ success: false, message, field: error.field ?? null })
    })
}

// Steps 2-6: no files. Lists can be JSON strings (rounds = '[{...}]') or one key per value
// (rounds[0][round_name], scoring_criteria[0], skill_ids[0], documents[0][document_name]), so more fields are allowed
const parseProjectForm = (req, res, next) => {
    multer({ limits: { fields: 200, fieldSize: 16 * 1024 } }).none()(req, res, (error) => {
        if (!error) return next()

        const messages = {
            LIMIT_UNEXPECTED_FILE: 'Files are not accepted for this request',
            LIMIT_FIELD_COUNT: 'Too many form fields (up to 200)',
            LIMIT_FIELD_VALUE: 'A form field is too long (up to 16 KB each)',
            LIMIT_FIELD_KEY: 'A form field name is too long',
        }
        return res.status(400).json({ success: false, message: messages[error.code] || 'Invalid form data', field: error.field || null })
    })
}

// Create Project (organization, customer type 2), after login: header Authorization: Bearer <token from POST /login>.
// FormData or JSON: app_id, device_id, customer_id, project_id
// (basic-info without project_id creates the draft). Lists (skill_ids, rounds, scoring_criteria, documents): see parseProjectForm.
router.post('/project/basic-info', uploadCoverImage, requireValidDevice, requireLogin, project.saveBasicInfo)
router.post('/project/location', parseProjectForm, requireValidDevice, requireLogin, project.saveLocation)
router.post('/project/eligibility', parseProjectForm, requireValidDevice, requireLogin, project.saveEligibility)
router.post('/project/audition-rounds', parseProjectForm, requireValidDevice, requireLogin, project.saveRounds)
router.post('/project/rules-documents', parseProjectForm, requireValidDevice, requireLogin, project.saveRules)
router.post('/project/fee', parseProjectForm, requireValidDevice, requireLogin, project.saveFee)
router.post('/project/publish', parseProjectForm, requireValidDevice, requireLogin, project.publishProject)
router.post('/project/details', parseProjectForm, requireValidDevice, requireLogin, project.getProject)
// Projects screen: tab (active | draft | completed), search, page, limit
router.post('/project/list', parseProjectForm, requireValidDevice, requireLogin, project.listProjects)
// Close a published project: app_id, device_id, customer_id, project_id
router.post('/project/close', parseProjectForm, requireValidDevice, requireLogin, project.closeProject)

module.exports = router
