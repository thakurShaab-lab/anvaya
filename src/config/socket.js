const { Server } = require('socket.io')
const logger = require('../utils/logger')
const { verifyToken } = require('./jwtToken')
const { findCustomer } = require('../models/talent/experience.model')
const messageModel = require('../models/message.model')

// Real-time messages (Socket.IO on the API server's port, path /socket.io).
// Sending stays on POST /auth/messages/send (it takes attachments); the socket pushes what happens:
//   server -> app: message:new, message:read, typing, presence
//   app -> server: conversation:join, conversation:leave, typing, message:read
// Rooms: "customer:<id>" (every connected device of the customer), "presence:<id>" (chats open with that customer).
// The connected-customers map is kept in this process: with more than one Node process, add the Socket.IO Redis adapter.

const CUSTOMER_TYPES = ['1', '2'] // 1 = talent, 2 = organization

let io = null
// customer_id -> number of connected sockets (phone + tablet = 2)
const connections = new Map()

const isOnline = (customerId) => connections.has(customerId)

// Sends an event to every connected device of the customer (no-op before the server starts)
const emitToCustomer = (customerId, event, payload) => {
    if (io) io.to(`customer:${customerId}`).emit(event, payload)
}

// Closes every open socket of the customer (account deleted)
const disconnectCustomer = (customerId) => {
    if (io) io.in(`customer:${customerId}`).disconnectSockets(true)
}

// The "Online" / "Last seen ..." text comes from the messages controller (loaded here to avoid a require loop)
const presencePayload = async (customerId) => {
    const { presence } = require('../controllers/talent/message.controller')
    const member = await messageModel.findMember(customerId)
    return { customer_id: customerId, ...presence(customerId, member?.lastSeenAt ?? null, Date.now()) }
}

const announcePresence = async (customerId) => {
    io.to(`presence:${customerId}`).emit('presence', await presencePayload(customerId))
}

const positiveId = (value) => {
    const number = Number(value)
    return Number.isInteger(number) && number > 0 ? number : null
}

// Handshake: auth { token, app_id, device_id, customer_id } (token may also be sent as "Authorization: Bearer <token>").
// The same checks as the HTTP APIs: login token, active talent / organization, its registered app and device.
const authenticate = async (socket, next) => {
    const fail = (message, field = null) => {
        const error = new Error(message)
        error.data = { success: false, message, field }
        next(error)
    }
    try {
        const auth = socket.handshake.auth || {}
        const [scheme, headerToken] = (socket.handshake.headers.authorization || '').split(' ')
        const token = auth.token || (scheme === 'Bearer' ? headerToken : null)
        const payload = token ? verifyToken(token) : null
        if (!Number.isInteger(payload?.id)) return fail('Please log in to continue')

        const customerId = positiveId(auth.customer_id)
        const appId = String(auth.app_id ?? '').trim()
        const deviceId = String(auth.device_id ?? '').trim()
        if (!appId || !deviceId) return fail('app_id and device_id are required', !appId ? 'app_id' : 'device_id')
        if (customerId !== payload.id) return fail('You are not logged in to this account', 'customer_id')

        const customer = await findCustomer(customerId)
        if (!customer || !CUSTOMER_TYPES.includes(customer.customerType)) return fail('Account not found', 'customer_id')
        if (customer.status !== '1') return fail('Your account is inactive. Please contact support.', 'customer_id')
        if (customer.appId !== appId || customer.deviceId !== deviceId) {
            return fail('This app / device is not registered for this account', 'device_id')
        }

        socket.data.customerId = customerId
        return next()
    } catch (error) {
        const dbError = error.cause || error
        logger.error('Socket login failed', { code: dbError.code, message: dbError.message })
        return fail('Something went wrong. Please try again later.')
    }
}

// The customer's conversation, or null
const memberConversation = async (socket, data) => {
    const conversationId = positiveId(data?.conversation_id)
    if (!conversationId) return null
    return messageModel.findConversation(conversationId, socket.data.customerId)
}

const reply = (ack, body) => {
    if (typeof ack === 'function') ack(body)
}
const notFound = { success: false, message: 'Conversation not found', field: 'conversation_id' }

// Handles an event; errors are logged and answered without stopping the connection
const handler = (name, fn) => async (data, ack) => {
    try {
        await fn(data, ack)
    } catch (error) {
        const dbError = error.cause || error
        logger.error(`Socket ${name} failed`, { code: dbError.code, message: dbError.message })
        reply(ack, { success: false, message: 'Something went wrong. Please try again later.', field: null })
    }
}

const onConnection = async (socket) => {
    const { customerId } = socket.data
    socket.join(`customer:${customerId}`)
    connections.set(customerId, (connections.get(customerId) || 0) + 1)
    try {
        await messageModel.touchPresence(customerId)
        if (connections.get(customerId) === 1) await announcePresence(customerId)
    } catch (error) {
        logger.error('Socket presence update failed', { message: (error.cause || error).message })
    }

    // Chat screen opened: presence of the other side; ack { success, data: { conversation_id, presence } }
    socket.on('conversation:join', handler('conversation:join', async (data, ack) => {
        const conversation = await memberConversation(socket, data)
        if (!conversation) return reply(ack, notFound)
        socket.join(`presence:${conversation.otherId}`)
        return reply(ack, {
            success: true,
            data: { conversation_id: conversation.conversationId, presence: await presencePayload(conversation.otherId) },
        })
    }))

    // Chat screen closed
    socket.on('conversation:leave', handler('conversation:leave', async (data, ack) => {
        const conversation = await memberConversation(socket, data)
        if (!conversation) return reply(ack, notFound)
        socket.leave(`presence:${conversation.otherId}`)
        return reply(ack, { success: true })
    }))

    // "typing..." : { conversation_id, is_typing } -> the other side gets typing { conversation_id, customer_id, is_typing }
    socket.on('typing', handler('typing', async (data, ack) => {
        const conversation = await memberConversation(socket, data)
        if (!conversation) return reply(ack, notFound)
        emitToCustomer(conversation.otherId, 'typing', {
            conversation_id: conversation.conversationId,
            customer_id: customerId,
            is_typing: data.is_typing === true || data.is_typing === 1 || data.is_typing === '1' || data.is_typing === 'true',
        })
        return reply(ack, { success: true })
    }))

    // A message arrived while the chat is open: { conversation_id } marks it read up to the latest message
    socket.on('message:read', handler('message:read', async (data, ack) => {
        const conversation = await memberConversation(socket, data)
        if (!conversation) return reply(ack, notFound)
        await markConversationRead(conversation, customerId)
        return reply(ack, { success: true, data: { conversation_id: conversation.conversationId, last_read_id: conversation.lastMessageId ?? 0 } })
    }))

    socket.on('disconnect', async () => {
        const left = (connections.get(customerId) || 1) - 1
        if (left > 0) return connections.set(customerId, left)
        connections.delete(customerId)
        try {
            await messageModel.touchPresence(customerId)
            await announcePresence(customerId)
        } catch (error) {
            logger.error('Socket presence update failed', { message: (error.cause || error).message })
        }
        return undefined
    })
}

// Marks the conversation read up to its latest message and tells the other side ("seen" ticks)
const markConversationRead = async (conversation, customerId) => {
    if (!conversation.lastMessageId || conversation.lastMessageId <= conversation.myLastReadId) return
    await messageModel.markRead(conversation.conversationId, customerId, conversation.lastMessageId)
    emitToCustomer(conversation.otherId, 'message:read', {
        conversation_id: conversation.conversationId,
        reader_id: customerId,
        last_read_id: conversation.lastMessageId,
    })
}

const initSocket = (server) => {
    io = new Server(server, { cors: { origin: '*' } })
    io.use(authenticate)
    io.on('connection', onConnection)
    return io
}

module.exports = { initSocket, emitToCustomer, isOnline, markConversationRead, disconnectCustomer }
