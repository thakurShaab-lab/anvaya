const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { getPaymentHistory, getPaymentDetails, downloadInvoice, downloadInvoiceByLink } = require('../../controllers/talent/payment.controller')

const router = express.Router()

// Talent and organization. Header: Authorization: Bearer <token>

// "Payment History". FormData: app_id, device_id, customer_id, type (optional: subscription | application | registration),
//   status (optional: successful | pending | failed), page, limit
router.post('/payments/history', parseFormData, requireValidDevice, requireLogin, getPaymentHistory)

// "Download Invoice" (PDF file). FormData: app_id, device_id, customer_id, payment_type, payment_id (from the history)
router.post('/payments/invoice', parseFormData, requireValidDevice, requireLogin, downloadInvoice)

// "Transaction details" (selected payment + invoice_url). FormData: app_id, device_id, customer_id, payment_type, payment_id
router.post('/payments/details', parseFormData, requireValidDevice, requireLogin, getPaymentDetails)

// invoice_url from the history / details: GET link with a signed token (valid 24 hours), returns the PDF file.
// The token is tied to the customer and the app / device it was issued to; both are checked again here.
router.get('/payments/invoice/download', downloadInvoiceByLink)

module.exports = router
