const crypto = require('crypto')
const fs = require('fs/promises')
const path = require('path')
const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { resolveImageUrl, resolveMediaUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { checkCustomer } = require('./notification.controller')
const { cleanText } = require('./register.validation')
const { MEDIA_FIELDS } = require('./portfolioMedia.controller')
const messageModel = require('../../models/message.model')
const { emitToCustomer, isOnline, markConversationRead } = require('../../config/socket')

const { id, integer, withDefault, baseFields } = fields
const optional = (schema) => z.preprocess((value) => (value === '' || value === null ? undefined : value), schema.optional())

const MESSAGE_DIR = 'messages'
const CUSTOMER_IMAGE_DIR = 'customers'
const MESSAGE_MAX = 2000
const ATTACHMENT_MAX_MB = 10
const ATTACHMENT_TYPES_TEXT = 'PDF, JPG, PNG, WEBP or HEIC'
const IST_OFFSET = 330 * 60000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const CUSTOMER_TYPES = { 1: 'talent', 2: 'organization' }

// ---------- Request schemas ----------

const messageText = z.string()
    .transform(cleanText)
    .pipe(z.string().max(MESSAGE_MAX, `Message must be ${MESSAGE_MAX} characters or less`))
    .transform((value) => value || null)

const conversationsSchema = z.strictObject({
    ...baseFields,
    search: optional(z.string().transform(cleanText).pipe(z.string().max(100, 'Search must be 100 characters or less'))),
    cursor: optional(id('Cursor')),
    limit: withDefault('20', integer('Limit', 1, 50)),
})
const startSchema = z.strictObject({ ...baseFields, receiver_id: id('Receiver ID') })
const threadSchema = z.strictObject({
    ...baseFields,
    conversation_id: id('Conversation ID'),
    // Older messages (scrolling up): the oldest message_id shown
    before: optional(id('Before')),
    // New messages (checking every few seconds): the newest message_id shown
    after: optional(id('After')),
    limit: withDefault('30', integer('Limit', 1, 100)),
}).refine((data) => !(data.before && data.after), { path: ['after'], message: 'Send either before or after, not both' })
// conversation_id (an open chat) or receiver_id (first message from a profile); message and / or the attachment file
const sendSchema = z.strictObject({
    ...baseFields,
    conversation_id: optional(id('Conversation ID')),
    receiver_id: optional(id('Receiver ID')),
    message: optional(messageText),
}).refine((data) => data.conversation_id || data.receiver_id, { path: ['conversation_id'], message: 'Conversation ID is required' })

// ---------- Helpers ----------

// Stored date-times are India time
const toTime = (value) => new Date(`${String(value).slice(0, 19).replace(' ', 'T')}+05:30`).getTime()
const indiaDate = (time) => new Date(time + IST_OFFSET).toISOString().slice(0, 10)
const dayDiff = (value, now) => Math.round((Date.parse(indiaDate(now)) - Date.parse(indiaDate(toTime(value)))) / 86400000)

// "2026-12-30 09:20:00" -> "9:20 AM"
const clockText = (value) => {
    const [hours, minutes] = String(value).slice(11, 16).split(':').map(Number)
    return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`
}
// "2 Oct", or "2 Oct 2025" in another year
const shortDate = (value, now) => {
    const [year, month, day] = String(value).slice(0, 10).split('-').map(Number)
    return `${day} ${MONTHS[month - 1]}${String(year) === indiaDate(now).slice(0, 4) ? '' : ` ${year}`}`
}
// Messages list: "9:20 AM" / "Yesterday" / "Mon" / "2 Oct"
const listTimeText = (value, now) => {
    const days = dayDiff(value, now)
    if (days <= 0) return clockText(value)
    if (days === 1) return 'Yesterday'
    if (days < 7) return WEEKDAYS[new Date(`${String(value).slice(0, 10)}T00:00:00Z`).getUTCDay()]
    return shortDate(value, now)
}
// Chat date separator: "Today" / "Yesterday" / "2 Oct"
const dateLabel = (value, now) => {
    const days = dayDiff(value, now)
    if (days <= 0) return 'Today'
    if (days === 1) return 'Yesterday'
    return shortDate(value, now)
}

// "Online" while the customer has the app connected (Socket.IO); else "Last seen ..." (last socket / messages API use)
const presence = (customerId, lastSeenAt, now) => {
    if (isOnline(customerId)) return { is_online: true, status_text: 'Online' }
    if (!lastSeenAt) return { is_online: false, status_text: '' }
    const days = dayDiff(lastSeenAt, now)
    if (days <= 0) return { is_online: false, status_text: `Last seen today at ${clockText(lastSeenAt)}` }
    if (days === 1) return { is_online: false, status_text: `Last seen yesterday at ${clockText(lastSeenAt)}` }
    return { is_online: false, status_text: `Last seen ${shortDate(lastSeenAt, now)}` }
}

// "Kalakshetra Arts" -> "KA"
const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join('')
// 225280 -> "220 KB"
const sizeText = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

const personData = async (req, person, now) => ({
    customer_id: person.customerId,
    customer_type: CUSTOMER_TYPES[person.customerType],
    name: person.name,
    initials: initials(person.name),
    profile_image: await resolveImageUrl(req, CUSTOMER_IMAGE_DIR, person.profileImage),
    is_verified: person.verificationStatus === 'verified',
    ...presence(person.customerId, person.lastSeenAt, now),
})

const attachmentData = async (req, message) => (message.attachmentFile
    ? {
        url: await resolveMediaUrl(req, MESSAGE_DIR, message.attachmentFile, null, env.staticFileBaseUrl),
        name: message.attachmentName,
        type: message.attachmentType,
        size: message.attachmentSize,
        size_text: `${message.attachmentType === 'pdf' ? 'PDF' : 'Image'} · ${sizeText(message.attachmentSize)}`,
    }
    : null)

// otherLastReadId: the other side's last read message (my messages up to it are "seen")
const messageData = async (req, message, { customerId, otherLastReadId, now }) => ({
    message_id: message.messageId,
    conversation_id: message.conversationId,
    is_mine: message.senderId === customerId,
    message: message.message,
    attachment: await attachmentData(req, message),
    is_read: message.senderId === customerId ? message.messageId <= otherLastReadId : true,
    date_label: dateLabel(message.createdAt, now),
    time_text: clockText(message.createdAt),
    created_at: message.createdAt,
})

// Messages list line: the text, or the attachment
const previewText = (message) => {
    if (message.message) return message.message
    if (message.attachmentType === 'pdf') return `📄 ${message.attachmentName || 'Document'}`
    return message.attachmentType ? '📷 Photo' : ''
}

// Customer of the token + presence update; false when the error is sent
const startRequest = async (req, res, data) => {
    if (!(await checkCustomer(req, res, data))) return false
    await messageModel.touchPresence(data.customer_id)
    return true
}

// The other side of a new chat: an active talent / organization, not the customer
const findReceiver = async (res, data) => {
    if (data.receiver_id === data.customer_id) {
        sendError(res, 400, 'You cannot message yourself', 'receiver_id')
        return null
    }
    const receiver = await messageModel.findMember(data.receiver_id)
    if (!receiver) sendError(res, 404, 'This account is not available for messages', 'receiver_id')
    return receiver
}

// Checks the uploaded attachment (size, real content) and moves it into uploads/messages; returns { error } or { values }
const saveAttachment = async (file) => {
    if (!file) return { values: {} }
    if (file.size > ATTACHMENT_MAX_MB * 1024 * 1024) return { error: [400, `Attachment must be ${ATTACHMENT_MAX_MB} MB or smaller`, 'attachment'] }

    const handle = await fs.open(file.path, 'r')
    const start = Buffer.alloc(16)
    const { bytesRead } = await handle.read(start, 0, 16, 0).finally(() => handle.close())
    let extension = null
    if (bytesRead === 16) extension = start.toString('ascii', 0, 5) === '%PDF-' ? 'pdf' : MEDIA_FIELDS.photos.detect(start)
    if (!extension) return { error: [400, `Attachment must be a valid ${ATTACHMENT_TYPES_TEXT} file`, 'attachment'] }

    const fileName = `${crypto.randomBytes(16).toString('hex')}.${extension}`
    await fs.rename(file.path, path.join(env.uploadDir, MESSAGE_DIR, fileName))
    // Name shown in the chat: multer reads it as latin1; control characters removed
    const originalName = path.basename(Buffer.from(file.originalname || '', 'latin1').toString('utf8'))
        .replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 255)
    return {
        values: {
            attachmentFile: fileName,
            attachmentName: originalName || `attachment.${extension}`,
            attachmentType: extension === 'pdf' ? 'pdf' : 'image',
            attachmentSize: file.size,
        },
    }
}

// ---------- Controllers ----------

// POST /messages/conversations: Messages screen (search, cursor, limit)
const listConversations = async (req, res) => {
    const result = conversationsSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await startRequest(req, res, data))) return undefined

        const rows = await messageModel.listConversations(data.customer_id, data)
        const hasMore = rows.length > data.limit
        const items = rows.slice(0, data.limit)
        const now = Date.now()

        const conversations = await Promise.all(items.map(async (row) => ({
            conversation_id: row.conversationId,
            other: await personData(req, {
                customerId: row.otherId,
                customerType: row.otherType,
                name: row.otherName,
                profileImage: row.otherImage,
                verificationStatus: row.otherVerificationStatus,
                lastSeenAt: row.otherLastSeenAt,
            }, now),
            last_message: {
                message_id: row.messageId,
                is_mine: row.senderId === data.customer_id,
                text: previewText(row),
                time_text: listTimeText(row.createdAt, now),
                created_at: row.createdAt,
            },
            unread_count: row.unreadCount,
        })))

        return res.status(200).json({
            success: true,
            message: conversations.length ? 'Conversations fetched successfully' : 'No conversations yet',
            data: { conversations, has_more: hasMore, next_cursor: hasMore ? items.at(-1).lastMessageId : null },
        })
    } catch (error) {
        return handleServerError(res, error, 'Conversations fetch')
    }
}

// POST /messages/start: opens the chat with a talent / organization (Message button, compose); creates it when new
const startConversation = async (req, res) => {
    const result = startSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await startRequest(req, res, data))) return undefined
        const receiver = await findReceiver(res, data)
        if (!receiver) return undefined

        const conversation = await messageModel.findOrCreateConversation(data.customer_id, data.receiver_id)
        return res.status(200).json({
            success: true,
            message: 'Conversation opened',
            data: {
                conversation_id: conversation.conversationId,
                other: await personData(req, receiver, Date.now()),
                has_messages: conversation.lastMessageId !== null,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Conversation start')
    }
}

// POST /messages/thread: chat screen; latest messages, older ones (before) or new ones (after). Marks the chat read.
const getThread = async (req, res) => {
    const result = threadSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await startRequest(req, res, data))) return undefined

        const conversation = await messageModel.findConversation(data.conversation_id, data.customer_id)
        if (!conversation) return sendError(res, 404, 'Conversation not found', 'conversation_id')

        const [other, { messages, hasMore }] = await Promise.all([
            messageModel.findMember(conversation.otherId),
            messageModel.listMessages(conversation.conversationId, data),
        ])
        // Also tells the other side (message:read) for the "seen" ticks
        await markConversationRead(conversation, data.customer_id)

        const now = Date.now()
        const context = { customerId: data.customer_id, otherLastReadId: conversation.otherLastReadId, now }
        return res.status(200).json({
            success: true,
            message: 'Messages fetched successfully',
            data: {
                conversation_id: conversation.conversationId,
                // null when the other account is no longer active (sending is then refused)
                other: other ? await personData(req, other, now) : null,
                can_reply: Boolean(other),
                // Oldest first; show date_label where it changes
                messages: await Promise.all(messages.map((message) => messageData(req, message, context))),
                // before / latest: more older messages; after: more new messages than the limit
                has_more: hasMore,
                oldest_message_id: messages[0]?.messageId ?? null,
                newest_message_id: messages.at(-1)?.messageId ?? null,
                // My messages up to this one are seen ("seen" ticks while the chat is open)
                other_last_read_id: conversation.otherLastReadId,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Messages fetch')
    }
}

// POST /messages/send: text and / or one attachment (file field "attachment")
const sendMessage = async (req, res) => {
    const result = sendSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!data.message && !req.file) return sendError(res, 400, 'Type a message or add an attachment', 'message')
        if (!(await startRequest(req, res, data))) return undefined

        let conversation
        if (data.conversation_id) {
            conversation = await messageModel.findConversation(data.conversation_id, data.customer_id)
            if (!conversation) return sendError(res, 404, 'Conversation not found', 'conversation_id')
            if (!(await messageModel.findMember(conversation.otherId))) {
                return sendError(res, 403, 'This account is not available for messages', 'conversation_id')
            }
        } else {
            if (!(await findReceiver(res, data))) return undefined
            conversation = await messageModel.findOrCreateConversation(data.customer_id, data.receiver_id)
        }

        const attachment = await saveAttachment(req.file)
        if (attachment.error) return sendError(res, ...attachment.error)

        const message = await messageModel.addMessage(conversation.conversationId, data.customer_id, {
            message: data.message ?? null,
            ...attachment.values,
        })
        logger.info('Message sent', { conversationId: conversation.conversationId, messageId: message.messageId })

        // Real time (Socket.IO): message:new to the receiver's devices and to the sender's other devices
        const now = Date.now()
        const [sender, receiver, forSender, forReceiver] = await Promise.all([
            messageModel.findMember(data.customer_id),
            messageModel.findMember(conversation.otherId),
            messageData(req, message, { customerId: data.customer_id, otherLastReadId: conversation.otherLastReadId, now }),
            messageData(req, message, { customerId: conversation.otherId, otherLastReadId: message.messageId, now }),
        ])
        if (receiver) {
            emitToCustomer(conversation.otherId, 'message:new', {
                conversation_id: conversation.conversationId,
                other: sender ? await personData(req, sender, now) : null,
                message: forReceiver,
                last_message: { message_id: message.messageId, is_mine: false, text: previewText(message), time_text: listTimeText(message.createdAt, now) },
            })
        }
        emitToCustomer(data.customer_id, 'message:new', {
            conversation_id: conversation.conversationId,
            other: receiver ? await personData(req, receiver, now) : null,
            message: forSender,
            last_message: { message_id: message.messageId, is_mine: true, text: previewText(message), time_text: listTimeText(message.createdAt, now) },
        })

        return res.status(200).json({ success: true, message: 'Message sent', data: forSender })
    } catch (error) {
        return handleServerError(res, error, 'Message send')
    }
}

module.exports = {
    MESSAGE_DIR,
    ATTACHMENT_MAX_MB,
    presence,
    listConversations,
    startConversation,
    getThread,
    sendMessage,
}
