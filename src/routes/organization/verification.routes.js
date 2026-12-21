const express = require('express')
const multer = require('multer')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { DOCUMENT_FIELDS, DOCUMENT_MAX_MB } = require('../../utils/organizationFiles')
const { getVerificationStatus, reuploadDocuments } = require('../../controllers/organization/verification.controller')

const router = express.Router()

const documentFields = Object.keys(DOCUMENT_FIELDS)

// registration_document / verification_document, one file each; the controller checks type and content
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: DOCUMENT_MAX_MB * 1024 * 1024, files: documentFields.length },
}).fields(documentFields.map((name) => ({ name, maxCount: 1 })))

const uploadDocuments = (req, res, next) => {
    upload(req, res, (error) => {
        if (!error) return next()

        let message = 'Invalid form data'
        if (error.code === 'LIMIT_FILE_SIZE') message = `Each document must be ${DOCUMENT_MAX_MB} MB or smaller`
        else if (error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT') {
            message = `Files can be sent only in ${documentFields.join(', ')} (one file each)`
        }
        return res.status(400).json({ success: false, message, field: error.field ?? null })
    })
}

// Organization (customer type 2) only. FormData: app_id, device_id, customer_id
//   reupload-documents also: registration_document and / or verification_document (files)
router.post('/verification-status', parseFormData, requireValidDevice, getVerificationStatus)
router.post('/reupload-documents', uploadDocuments, requireValidDevice, reuploadDocuments)

module.exports = router
