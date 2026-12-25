const crypto = require('crypto')
const { z } = require('zod')
const logger = require('../../utils/logger')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { IMAGE_DIRS } = require('./home.controller')
const { loadApplication, calculateFees } = require('./application.controller')
const applicationModel = require('../../models/talent/application.model')

const { id, baseFields } = fields

const CURRENCY = 'INR'

// Payment method choices on the Application Fee screen
const PAYMENT_METHODS = [
    { value: 'upi', label: 'UPI', description: 'GPay, PhonePe, Paytm' },
    { value: 'card', label: 'Card', description: null },
    { value: 'net_banking', label: 'Net Banking', description: null },
]

// UPI ID: name@bank, e.g. aanya@okhdfc
const UPI_PATTERN = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/

const feeSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
})

const paySchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
    payment_method: z.enum(PAYMENT_METHODS.map((method) => method.value), {
        error: (issue) => (issue.input === undefined || issue.input === ''
            ? 'Payment method is required'
            : 'Payment method must be upi, card or net_banking'),
    }),
    // UPI only
    upi_id: z.preprocess(
        (value) => (value === '' || value === null ? undefined : value),
        z.string().trim().max(100, 'Enter a valid UPI ID').regex(UPI_PATTERN, 'Enter a valid UPI ID, e.g. name@okhdfc').optional()
    ),
}).superRefine((data, ctx) => {
    if (data.payment_method === 'upi' && !data.upi_id) {
        ctx.addIssue({ code: 'custom', path: ['upi_id'], message: 'UPI ID is required for UPI payments' })
    }
})

// The submitted application that has a fee; sends the error and returns null otherwise
const checkPayable = (res, application) => {
    let problem = null
    if (!application || application.status === 'draft') problem = [409, 'Please submit your application first', 'project_id']
    else if (application.paymentStatus === 'free') problem = [409, 'This application has no fee to pay', 'project_id']
    if (!problem) return true
    sendError(res, ...problem)
    return false
}

const receiptData = (payment) => (payment
    ? {
        payment_id: payment.paymentId,
        transaction_ref: payment.transactionRef,
        amount: Number(payment.amount),
        currency: payment.currency,
        payment_method: payment.paymentMethod,
        upi_id: payment.upiId,
        paid_at: payment.paidAt,
    }
    : null)

// The amounts saved on a paid application
const savedFees = (application) => ({
    applicationFee: Number(application.applicationFee),
    platformFee: Number(application.platformFee),
    gstPercent: Number(application.gstPercent),
    gstAmount: Number(application.gstAmount),
    totalAmount: Number(application.totalAmount),
})

// Everything the Application Fee screen shows. Not paid yet: the fee worked out now from the database (project fee,
// wl_site_settings platform_fee, GST); paid: the amounts that were paid.
const feeData = async (req, { talent, project, application }) => {
    const [coverImage, payment, savedUpiId, fees] = await Promise.all([
        resolveImageUrl(req, IMAGE_DIRS.project, project.coverImage),
        applicationModel.findPayment(application.applicationId),
        applicationModel.findLastUpiId(talent.customerId),
        application.paymentStatus === 'paid' ? savedFees(application) : calculateFees(project),
    ])

    return {
        application_id: application.applicationId,
        // pending (to pay) or paid
        payment_status: application.paymentStatus,
        is_paid: application.paymentStatus === 'paid',
        project: {
            project_id: project.projectId,
            project_name: project.projectName,
            cover_image: coverImage,
            organization_name: project.organizationName,
        },
        fees: {
            currency: CURRENCY,
            application_fee: fees.applicationFee,
            platform_fee: fees.platformFee,
            gst_percent: fees.gstPercent,
            gst_amount: fees.gstAmount,
            total_amount: fees.totalAmount,
        },
        payment_methods: PAYMENT_METHODS,
        // The UPI ID of the talent's last UPI payment, to prefill the UPI field
        saved_upi_id: savedUpiId,
        // Receipt once paid
        payment: receiptData(payment),
    }
}

// POST /project/apply/fee: the Application Fee screen
const getApplicationFee = async (req, res) => {
    const result = feeSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const context = await loadApplication(req, res, result.data)
        if (!context || !checkPayable(res, context.application)) return null

        return res.status(200).json({
            success: true,
            message: 'Application fee fetched successfully',
            data: await feeData(req, context),
        })
    } catch (error) {
        return handleServerError(res, error, 'Application fee')
    }
}

// POST /project/apply/pay: pays the application fee. No payment gateway yet: the payment is recorded and the
// application is marked paid straight away (the organization then sees the application).
const payApplicationFee = async (req, res) => {
    const result = paySchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const context = await loadApplication(req, res, data)
        if (!context || !checkPayable(res, context.application)) return null
        const { talent, project, application } = context

        if (application.paymentStatus === 'paid') return sendError(res, 409, 'Application fee is already paid', 'project_id')
        if (project.status === 'closed') return sendError(res, 409, 'This project is closed', 'project_id')

        // The amount to pay, worked out now from the database; saved on the application with the payment
        const fees = await calculateFees(project)
        if (fees.totalAmount <= 0) return sendError(res, 409, 'This application has no fee to pay', 'project_id')

        const paid = await applicationModel.payApplication(application.applicationId, {
            applicationFee: fees.applicationFee.toFixed(2),
            platformFee: fees.platformFee.toFixed(2),
            gstPercent: fees.gstPercent.toFixed(2),
            gstAmount: fees.gstAmount.toFixed(2),
            totalAmount: fees.totalAmount.toFixed(2),
        }, {
            customerId: talent.customerId,
            transactionRef: `ANV${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
            amount: fees.totalAmount.toFixed(2),
            currency: CURRENCY,
            paymentMethod: data.payment_method,
            upiId: data.payment_method === 'upi' ? data.upi_id.toLowerCase() : null,
        })
        if (!paid) return sendError(res, 409, 'Application fee is already paid', 'project_id')
        logger.info('Application fee paid', { customerId: talent.customerId, applicationId: application.applicationId, method: data.payment_method })

        const updated = await applicationModel.findApplication(project.projectId, talent.customerId)
        return res.status(200).json({
            success: true,
            message: 'Payment successful. Your application has been submitted to the organization.',
            data: await feeData(req, { ...context, application: updated }),
        })
    } catch (error) {
        return handleServerError(res, error, 'Application fee payment')
    }
}

module.exports = { CURRENCY, PAYMENT_METHODS, UPI_PATTERN, getApplicationFee, payApplicationFee }
