const express = require('express')
const rateLimit = require('express-rate-limit')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { requireLogin } = require('../../middleware/auth')
const { singleUpload } = require('../../middleware/singleUpload')
const messages = require('../../controllers/talent/message.controller')

const router = express.Router()

const auth = [parseFormData, requireValidDevice, requireLogin]

// Per IP
const sendLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many messages. Please try again later.', field: null },
})

// The attachment: checked and saved in uploads/messages by the controller
const uploadAttachment = singleUpload({ dir: messages.MESSAGE_DIR, field: 'attachment', maxSizeMb: messages.ATTACHMENT_MAX_MB, label: 'Attachment' })

// Talent and organization after login (Authorization: Bearer <token>). Every request: app_id, device_id, customer_id.

// Messages screen: search (name), limit (default 20, max 50), cursor (next_cursor of the previous page)
router.post('/messages/conversations', ...auth, messages.listConversations)
// Open / create the chat with a talent or organization: receiver_id
router.post('/messages/start', ...auth, messages.startConversation)
// Chat thread: conversation_id; before (older) or after (new, for checking every few seconds); limit (default 30, max 100)
router.post('/messages/thread', ...auth, messages.getThread)
// Send: conversation_id (or receiver_id), message and / or file "attachment" (PDF or image, 10 MB)
router.post('/messages/send', sendLimiter, uploadAttachment, requireValidDevice, requireLogin, messages.sendMessage)

module.exports = router
