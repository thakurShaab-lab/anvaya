const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { resolveMediaUrl } = require('../../utils/mediaUrl')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { appId, deviceId } = require('../talent/register.validation')
const { DOCUMENT_DIR, DOCUMENT_FIELDS, checkOrganizationFiles, saveOrganizationFiles, removeFiles } = require('../../utils/organizationFiles')
const verificationModel = require('../../models/organization/verification.model')

const verificationSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    customer_id: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string({ error: 'Customer ID is required' }).trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number)
    ),
})

const sendError = (res, status, message, field = null) => {
    return res.status(status).json({ success: false, message, field })
}

const sendBadRequest = (res, error) => {
    const issue = error.issues[0]
    const field = issue.path.length ? issue.path.join('.') : null
    return res.status(400).json({
        success: false,
        message: field ? withFieldName(fieldLabel(issue.path), issue.message) : issue.message,
        field,
    })
}

const handleServerError = (res, error, action) => {
    const dbError = error.cause || error
    logger.error(`${action} failed`, { code: dbError.code, message: dbError.message })

    const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
    if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
    return sendError(res, 500, 'Something went wrong. Please try again later.')
}

// Organization (customer type 2) only; the account may still be inactive (it is under review).
// Sends the error and returns null when the request is not allowed.
const findOrganization = async (res, data) => {
    const customer = await verificationModel.findCustomerVerification(data.customer_id)
    if (!customer) {
        sendError(res, 404, 'Account not found', 'customer_id')
        return null
    }
    if (customer.customerType !== '2') {
        sendError(res, 403, 'Verification status is only for organization accounts', 'customer_id')
        return null
    }
    if (customer.appId !== data.app_id || customer.deviceId !== data.device_id) {
        sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        return null
    }
    return customer
}

// Data for the "Verification Status" screen: Under Review / Verified / Rejected
const verificationData = async (req, customerId, customer, documents) => {
    // Accounts registered before verification was introduced have no status yet: shown as under review
    const status = customer.verificationStatus || 'pending'
    const isPending = status === 'pending'
    const etaMinutes = verificationModel.REVIEW_ETA_DAYS * 24 * 60

    return {
        customer_id: customerId,
        verification_status: status,
        is_active: customer.status === '1',
        submitted_at: customer.submittedAt,
        reviewed_at: isPending ? null : customer.reviewedAt,
        eta_days: isPending ? verificationModel.REVIEW_ETA_DAYS : null,
        expected_by: isPending ? customer.expectedBy : null,
        // Progress bar while under review; stays below 100 until the admin has reviewed it
        review_progress_percent: isPending ? Math.min(95, Math.round((customer.minutesSinceSubmitted / etaMinutes) * 100)) : 100,
        admin_remarks: status === 'rejected' ? customer.verificationNote || null : null,
        can_reupload_documents: status === 'rejected',
        documents: await Promise.all(documents.map(async (document) => ({
            id: document.id,
            document_type: document.documentType,
            original_name: document.originalName,
            file_size: document.fileSize,
            is_approved: document.status === '1',
            uploaded_at: document.uploadedAt,
            url: await resolveMediaUrl(req, DOCUMENT_DIR, document.fileName, null, env.staticFileBaseUrl),
        }))),
    }
}

const STATUS_MESSAGES = {
    pending: 'Your documents are under review',
    verified: 'Your organization is verified',
    rejected: 'Your verification was rejected. Please re-upload the documents.',
}

// POST /verification-status
const getVerificationStatus = async (req, res) => {
    const result = verificationSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const customer = await findOrganization(res, result.data)
        if (!customer) return

        const documents = await verificationModel.findDocuments(result.data.customer_id)
        const data = await verificationData(req, result.data.customer_id, customer, documents)

        return res.status(200).json({ success: true, message: STATUS_MESSAGES[data.verification_status], data })
    } catch (error) {
        return handleServerError(res, error, 'Verification status')
    }
}

// POST /reupload-documents: only after rejection; the new files become the latest documents of their type
// (waiting for admin approval) and the organization goes back to "Under Review"
const reuploadDocuments = async (req, res) => {
    const result = verificationSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const sentFields = Object.keys(DOCUMENT_FIELDS).filter((field) => req.files?.[field]?.length)
    if (!sentFields.length) {
        return sendError(res, 400, 'Upload the registration document and / or the verification document', 'registration_document')
    }

    let savedPaths = []

    try {
        const checked = await checkOrganizationFiles(req.files)
        if (checked.error) return sendError(res, 400, checked.error.message, checked.error.field)

        const customer = await findOrganization(res, result.data)
        if (!customer) return
        if (customer.verificationStatus !== 'rejected') {
            return sendError(res, 409, customer.verificationStatus === 'verified'
                ? 'Your organization is already verified'
                : 'Your documents are already under review', 'customer_id')
        }

        const saved = await saveOrganizationFiles({ logo: null, documents: checked.documents })
        savedPaths = saved.paths

        const replaced = await verificationModel.replaceDocuments(result.data.customer_id, saved.documents)
        if (!replaced) {
            await removeFiles(savedPaths)
            return sendError(res, 409, 'Your documents are already under review', 'customer_id')
        }
        logger.info('Organization documents re-uploaded', { customerId: result.data.customer_id, documents: saved.documents.length })

        const [updated, documents] = await Promise.all([
            verificationModel.findCustomerVerification(result.data.customer_id),
            verificationModel.findDocuments(result.data.customer_id),
        ])

        return res.status(200).json({
            success: true,
            message: 'Documents uploaded successfully. Your organization is under review again.',
            data: await verificationData(req, result.data.customer_id, updated, documents),
        })
    } catch (error) {
        await removeFiles(savedPaths)
        return handleServerError(res, error, 'Document re-upload')
    }
}

module.exports = { getVerificationStatus, reuploadDocuments }
