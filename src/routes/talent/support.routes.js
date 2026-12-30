const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const rateLimit = require('express-rate-limit')
const { requireLogin } = require('../../middleware/auth')
const { singleUpload } = require('../../middleware/singleUpload')
const support = require('../../controllers/talent/support.controller')

const { getHelpSupport, getLegalPages } = support

const router = express.Router()

// "Help & Support" (talent and organization). Header: Authorization: Bearer <token>
// FormData: app_id, device_id, customer_id, search (optional)
router.post('/help-support', parseFormData, requireValidDevice, requireLogin, getHelpSupport)

// "Legal & About" (common: talent, organization and before login; no token). FormData: app_id, device_id, page (terms | privacy | about)
router.post('/legal-pages', parseFormData, requireValidDevice, getLegalPages)

// Support tickets (talent and organization). Header: Authorization: Bearer <token>. FormData: app_id, device_id, customer_id
const ticketLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many tickets. Please try again later.', field: null },
})
const uploadScreenshot = singleUpload({ dir: support.TICKET_DIR, field: 'screenshot', maxSizeMb: support.SCREENSHOT_MAX_MB, label: 'Screenshot' })

// Support Ticket screen: categories, response time note
router.post('/support/ticket/form', parseFormData, requireValidDevice, requireLogin, support.getTicketForm)
// Submit: category, subject, description, file "screenshot" (optional image)
router.post('/support/ticket/create', ticketLimiter, uploadScreenshot, requireValidDevice, requireLogin, support.createTicket)
// My tickets: status (optional), page, limit; one ticket: ticket_id
router.post('/support/tickets', parseFormData, requireValidDevice, requireLogin, support.listTickets)
router.post('/support/ticket/details', parseFormData, requireValidDevice, requireLogin, support.getTicketDetails)

module.exports = router
