const crypto = require('crypto')
const jwt = require('jsonwebtoken')
const { z } = require('zod')
const env = require('../../config/env')
const { findCustomer } = require('../../models/talent/experience.model')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { findPlanCustomer, billingPeriod, durationText } = require('./plan.controller')
const { calculateFees } = require('./application.controller')
const paymentModel = require('../../models/payment.model')
const { buildInvoicePdf } = require('../../utils/invoicePdf')

const { id, integer, choice, withDefault, baseFields } = fields
const optional = (schema) => z.preprocess((value) => (value === '' || value === null ? undefined : value), schema.optional())

const PAYMENT_TYPES = [
    { value: 'subscription', label: 'Subscription' },
    { value: 'application', label: 'Application fee' },
    { value: 'registration', label: 'Registration fee' },
]
const PAYMENT_STATUSES = [
    { value: 'successful', label: 'Successful' },
    { value: 'pending', label: 'Pending' },
    { value: 'failed', label: 'Failed' },
]
const METHOD_LABELS = { upi: 'UPI', card: 'Card', net_banking: 'Net Banking' }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const historySchema = z.strictObject({
    ...baseFields,
    type: optional(choice('Type', PAYMENT_TYPES.map((item) => item.value))),
    status: optional(choice('Status', PAYMENT_STATUSES.map((item) => item.value))),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
})

const invoiceSchema = z.strictObject({
    ...baseFields,
    payment_type: choice('Payment type', PAYMENT_TYPES.map((item) => item.value)),
    payment_id: id('Payment ID'),
})

// "2026-10-06 11:30:00" -> "6 Oct 2026"
const dateText = (value) => {
    if (!value) return null
    const [year, month, day] = String(value).slice(0, 10).split('-').map(Number)
    return `${day} ${MONTHS[month - 1]} ${year}`
}

// "2027-06-29 11:00:00" -> "2027-06-28"
const dayBefore = (value) => {
    const [year, month, day] = String(value).slice(0, 10).split('-').map(Number)
    return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10)
}

// "2026-10-06 09:38:00" -> "6 Oct 2026, 9:38 AM"
const dateTimeText = (value) => {
    if (!value) return null
    const [hours, minutes] = String(value).slice(11, 16).split(':').map(Number)
    return `${dateText(value)}, ${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`
}

// Invoice download link: a signed token (24 hours) for one payment of one customer, tied to the app / device that
// asked for it. The link works without headers or form fields (browser / download manager); the download checks the
// account and its current app / device again. The token has no "id", so it can never be used as a login token.
const INVOICE_LINK_HOURS = 24
const deviceHash = (appId, deviceId) => crypto.createHash('sha256').update(`${appId}|${deviceId}`).digest('hex').slice(0, 32)

const invoiceUrl = (req, customer, data, type, paymentId) => {
    const token = jwt.sign(
        { purpose: 'invoice', cid: data.customer_id, type, pid: paymentId, dh: deviceHash(data.app_id, data.device_id) },
        process.env.JWT_SECRET,
        { expiresIn: `${INVOICE_LINK_HOURS}h` }
    )
    return `${req.protocol}://${req.get('host')}${env.apiBasePath}/auth/payments/invoice/download?token=${encodeURIComponent(token)}`
}

const statusLabel = (status) => PAYMENT_STATUSES.find((item) => item.value === status)?.label ?? status

// "Payment History": plan purchases, application fees (paid and still to pay) and the registration fee, newest first.
// Filters: type, status. Talent and organizations, each their own payments.
const getPaymentHistory = async (req, res) => {
    const result = historySchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data

    try {
        const customer = await findPlanCustomer(req, res, data)
        if (!customer) return undefined

        const { rows, total } = await paymentModel.listPayments(
            data.customer_id,
            { type: data.type, status: data.status },
            { limit: data.limit, offset: (data.page - 1) * data.limit }
        )

        const items = await Promise.all(rows.map(async (row) => {
            // Still to pay: the amount the Application Fee screen asks for now (fees can change until paid)
            const amount = row.status === 'pending' && row.payment_type === 'application'
                ? (await calculateFees({ isPaid: row.is_paid, applicationFee: row.application_fee })).totalAmount
                : Number(row.amount)
            return {
                payment_type: row.payment_type,
                payment_id: row.payment_id,
                title: row.title,
                transaction_ref: row.transaction_ref,
                amount,
                currency: row.currency,
                status: row.status,
                status_label: statusLabel(row.status),
                payment_method: row.payment_method,
                paid_at: row.paid_at ? String(row.paid_at).slice(0, 19) : null,
                date_text: dateText(row.paid_at),
                application_id: row.application_id,
                project_id: row.project_id,
                // Invoice for successful payments that have a payment record; invoice_url = PDF download link (24 hours)
                can_download_invoice: row.status === 'successful' && row.payment_id ? 1 : 0,
                invoice_url: row.status === 'successful' && row.payment_id
                    ? invoiceUrl(req, customer, data, row.payment_type, row.payment_id)
                    : null,
                // Pending application fee: the app can open the Application Fee screen (project_id)
                can_pay: row.status === 'pending' ? 1 : 0,
            }
        }))

        return res.status(200).json({
            success: true,
            message: total ? 'Payment history fetched successfully' : 'No payments found',
            data: {
                total,
                page: data.page,
                limit: data.limit,
                total_pages: Math.ceil(total / data.limit),
                applied_filters_count: [data.type, data.status].filter(Boolean).length,
                filters: { types: PAYMENT_TYPES, statuses: PAYMENT_STATUSES },
                payments: items,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Payment history fetch')
    }
}

// Invoice lines per payment type
const invoiceContent = (type, payment) => {
    const total = Number(payment.total_amount)
    if (type === 'subscription') {
        const plan = { durationValue: payment.duration_value, durationUnit: payment.duration_unit }
        const duration = durationText(plan)
        // Same as the plan screen: valid until the day before the expiry day
        const validity = payment.expires_at ? `${dateText(payment.starts_at)} – ${dateText(dayBefore(payment.expires_at))}` : null
        return {
            title: `${payment.plan_name} subscription`,
            items: [{
                description: [`${payment.plan_name}${duration ? ` · ${billingPeriod(plan).label}` : ''} subscription`, validity && `Validity: ${validity}`]
                    .filter(Boolean).join('\n'),
                amount: total,
            }],
            totals: [{ label: 'Total paid', amount: total, bold: true }],
        }
    }
    if (type === 'application') {
        const gstPercent = Number(payment.gst_percent)
        return {
            title: `Application · ${payment.project_name}`,
            items: [
                { description: `Application fee – ${payment.project_name}${payment.organization_name ? `\nOrganized by ${payment.organization_name}` : ''}`, amount: payment.application_fee },
                ...(Number(payment.platform_fee) > 0 ? [{ description: 'Platform fee', amount: payment.platform_fee }] : []),
            ],
            totals: [
                { label: 'Subtotal', amount: Number(payment.application_fee) + Number(payment.platform_fee) },
                ...(gstPercent > 0 ? [{ label: `GST (${gstPercent}%)`, amount: payment.gst_amount }] : []),
                { label: 'Total paid', amount: total, bold: true },
            ],
        }
    }
    const gstPercent = Number(payment.gst_percent)
    return {
        title: 'Registration fee',
        items: [{ description: 'One-time platform registration fee', amount: payment.fee_amount }],
        totals: [
            { label: 'Subtotal', amount: payment.fee_amount },
            ...(gstPercent > 0 ? [{ label: `GST (${gstPercent}%)`, amount: payment.gst_amount }] : []),
            { label: 'Total paid', amount: total, bold: true },
        ],
    }
}

// Builds and sends the invoice PDF of one successful payment
const sendInvoicePdf = async (res, customerId, type, paymentId) => {
    const payment = await paymentModel.findInvoicePayment(customerId, type, paymentId)
    if (!payment) return sendError(res, 404, 'Invoice not found', 'payment_id')

    const [billTo, company] = await Promise.all([paymentModel.findBillTo(customerId), paymentModel.findCompany()])
    const content = invoiceContent(type, payment)
    const name = billTo.customer_type === '2' && billTo.organization_name
        ? billTo.organization_name
        : `${billTo.first_name} ${billTo.last_name || ''}`.trim()

    const pdf = await buildInvoicePdf({
        company: {
            name: company.site_name || 'ANVAYA',
            tagline: company.site_tagline,
            address: company.contact_address,
            email: company.contact_email,
            phone: company.contact_phone,
            license: company.company_license,
        },
        invoiceNo: `INV-${payment.transaction_ref}`,
        date: dateText(payment.paid_at),
        billTo: {
            name,
            lines: [billTo.email, billTo.mobile_number, [billTo.city, billTo.state, billTo.country].filter(Boolean).join(', ')],
        },
        details: [
            ['Transaction', payment.transaction_ref],
            ['Paid on', dateText(payment.paid_at)],
            ['Method', METHOD_LABELS[payment.payment_method] || null],
            ['UPI ID', payment.upi_id],
            ['For', content.title],
        ],
        items: content.items,
        totals: content.totals,
        currency: payment.currency || 'INR',
    })

    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="invoice-${payment.transaction_ref}.pdf"`)
    res.setHeader('Content-Length', pdf.length)
    return res.status(200).end(pdf)
}

// "Download Invoice" (POST with the usual fields): the invoice of one successful payment as a PDF file
const downloadInvoice = async (req, res) => {
    const result = invoiceSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data

    try {
        const customer = await findPlanCustomer(req, res, data)
        if (!customer) return undefined
        return await sendInvoicePdf(res, data.customer_id, data.payment_type, data.payment_id)
    } catch (error) {
        return handleServerError(res, error, 'Invoice download')
    }
}

// GET invoice_url from Payment History / Transaction Details: checks the signed link, the account and its app / device
const downloadInvoiceByLink = async (req, res) => {
    const expired = () => sendError(res, 401, 'This invoice link has expired. Please open Payment History again.')

    let link
    try {
        link = jwt.verify(String(req.query.token || ''), process.env.JWT_SECRET)
    } catch {
        return expired()
    }
    if (link?.purpose !== 'invoice' || !Number.isInteger(link.cid) || !Number.isInteger(link.pid)
        || !PAYMENT_TYPES.some((item) => item.value === link.type)) return expired()

    try {
        const customer = await findCustomer(link.cid)
        if (!customer || !['1', '2'].includes(customer.customerType)) return sendError(res, 404, 'Account not found')
        if (customer.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.')
        if (deviceHash(customer.appId, customer.deviceId) !== link.dh) {
            return sendError(res, 403, 'This app / device is not registered for this account')
        }
        return await sendInvoicePdf(res, link.cid, link.type, link.pid)
    } catch (error) {
        return handleServerError(res, error, 'Invoice download')
    }
}

// "Transaction details": one payment with its amounts, mode and the invoice download link
const getPaymentDetails = async (req, res) => {
    const result = invoiceSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data

    try {
        const customer = await findPlanCustomer(req, res, data)
        if (!customer) return undefined

        const payment = await paymentModel.findInvoicePayment(data.customer_id, data.payment_type, data.payment_id, { successfulOnly: false })
        if (!payment) return sendError(res, 404, 'Payment not found', 'payment_id')

        const total = Number(payment.total_amount)
        let title = 'Registration fee'
        let items = [{ label: 'Registration fee', amount: Number(payment.fee_amount) }]
        let taxPercent = Number(payment.gst_percent || 0)
        let taxAmount = Number(payment.gst_amount || 0)

        if (data.payment_type === 'subscription') {
            const plan = { durationValue: payment.duration_value, durationUnit: payment.duration_unit }
            title = durationText(plan) ? `${payment.plan_name} · ${billingPeriod(plan).label}` : payment.plan_name
            // Plans are sold at their price, without GST
            items = [{ label: payment.plan_name, amount: total }]
            taxPercent = 0
            taxAmount = 0
        } else if (data.payment_type === 'application') {
            title = `Application · ${payment.project_name}`
            items = [
                { label: 'Application fee', amount: Number(payment.application_fee) },
                ...(Number(payment.platform_fee) > 0 ? [{ label: 'Platform fee', amount: Number(payment.platform_fee) }] : []),
            ]
        }

        const status = payment.status === 'success' ? 'successful' : 'failed'
        const method = METHOD_LABELS[payment.payment_method] || null

        return res.status(200).json({
            success: true,
            message: 'Payment details fetched successfully',
            data: {
                payment_type: data.payment_type,
                payment_id: data.payment_id,
                title,
                amount: total,
                currency: payment.currency,
                status,
                status_label: statusLabel(status),
                transaction_id: payment.transaction_ref,
                payment_date: payment.paid_at ? String(payment.paid_at).slice(0, 19) : null,
                payment_date_text: dateTimeText(payment.paid_at),
                payment_mode: payment.payment_method,
                // "UPI · aanya@okhdfc"
                payment_mode_text: method && payment.upi_id ? `${method} · ${payment.upi_id}` : method,
                // Payment gateway reference (empty until a payment gateway is connected)
                reference_number: payment.gateway_payment_id,
                items,
                subtotal: Math.round((total - taxAmount) * 100) / 100,
                tax_label: taxPercent > 0 ? `GST ${taxPercent}%` : null,
                tax_percent: taxPercent,
                tax_amount: taxAmount,
                total,
                invoice_url: status === 'successful' ? invoiceUrl(req, customer, data, data.payment_type, data.payment_id) : null,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Payment details fetch')
    }
}

module.exports = { getPaymentHistory, getPaymentDetails, downloadInvoice, downloadInvoiceByLink }
