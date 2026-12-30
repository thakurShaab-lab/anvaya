const { and, asc, desc, eq, gt, inArray, isNotNull, lt, or, sql } = require('drizzle-orm')
const db = require('../config/drizzle')
const { wlCustomers } = require('../schema/wl-customers')
const { wlConversations } = require('../schema/wl-conversations')
const { wlMessages } = require('../schema/wl-messages')
const { wlCustomerPresence } = require('../schema/wl-customer-presence')

// The pair is saved smaller customer_id first, so each pair has one conversation
const pairOf = (customerId, otherId) => (customerId < otherId ? [customerId, otherId] : [otherId, customerId])

// The customer's side of a conversation row
const isOne = (customerId) => sql`${wlConversations.customerOneId} = ${customerId}`
const otherIdOf = (customerId) => sql`IF(${isOne(customerId)}, ${wlConversations.customerTwoId}, ${wlConversations.customerOneId})`
const myLastReadOf = (customerId) => sql`IF(${isOne(customerId)}, ${wlConversations.oneLastReadId}, ${wlConversations.twoLastReadId})`
const memberOf = (customerId) => or(eq(wlConversations.customerOneId, customerId), eq(wlConversations.customerTwoId, customerId))

// Subqueries name their tables in full: Drizzle leaves columns unqualified inside sql`` subqueries.
const unreadOf = (customerId) => sql`(SELECT COUNT(*) FROM wl_messages AS unread_message
    WHERE unread_message.conversation_id = wl_conversations.conversation_id AND unread_message.sender_id <> ${customerId}
    AND unread_message.message_id > ${myLastReadOf(customerId)})`

const like = (value) => `%${value.replace(/[\\%_]/g, '\\$&')}%`
const customerName = sql`IF(${wlCustomers.customerType} = '2', ${wlCustomers.organizationName}, TRIM(CONCAT(${wlCustomers.firstName}, ' ', ${wlCustomers.lastName})))`

const messageFields = {
    messageId: wlMessages.messageId,
    conversationId: wlMessages.conversationId,
    senderId: wlMessages.senderId,
    message: wlMessages.message,
    attachmentFile: wlMessages.attachmentFile,
    attachmentName: wlMessages.attachmentName,
    attachmentType: wlMessages.attachmentType,
    attachmentSize: wlMessages.attachmentSize,
    createdAt: wlMessages.createdAt,
}

// ---------- Customers / presence ----------

// Active talent or organization, with what the chat header shows
const findMember = async (customerId) => {
    const [customer] = await db
        .select({
            customerId: wlCustomers.customerId,
            customerType: wlCustomers.customerType,
            name: sql`${customerName}`.mapWith(String),
            profileImage: wlCustomers.profileImage,
            verificationStatus: wlCustomers.verificationStatus,
            lastSeenAt: wlCustomerPresence.lastSeenAt,
        })
        .from(wlCustomers)
        .leftJoin(wlCustomerPresence, eq(wlCustomerPresence.customerId, wlCustomers.customerId))
        .where(and(eq(wlCustomers.customerId, customerId), inArray(wlCustomers.customerType, ['1', '2']), eq(wlCustomers.status, '1')))
        .limit(1)
    return customer || null
}

const touchPresence = async (customerId) => db
    .insert(wlCustomerPresence)
    .values({ customerId, lastSeenAt: sql`NOW()` })
    .onDuplicateKeyUpdate({ set: { lastSeenAt: sql`NOW()` } })

// ---------- Conversations ----------

const findConversation = async (conversationId, customerId) => {
    const [conversation] = await db
        .select({
            conversationId: wlConversations.conversationId,
            otherId: sql`${otherIdOf(customerId)}`.mapWith(Number),
            myLastReadId: sql`${myLastReadOf(customerId)}`.mapWith(Number),
            // The other side's last read message ("seen" on my messages)
            otherLastReadId: sql`IF(${isOne(customerId)}, ${wlConversations.twoLastReadId}, ${wlConversations.oneLastReadId})`.mapWith(Number),
            lastMessageId: wlConversations.lastMessageId,
        })
        .from(wlConversations)
        .where(and(eq(wlConversations.conversationId, conversationId), memberOf(customerId)))
        .limit(1)
    return conversation || null
}

// The conversation of the pair, created when there is none yet (INSERT IGNORE: two first messages at once)
const findOrCreateConversation = async (customerId, otherId) => {
    const [one, two] = pairOf(customerId, otherId)
    await db.insert(wlConversations).ignore().values({ customerOneId: one, customerTwoId: two, createdAt: sql`NOW()` })
    const [row] = await db
        .select({ conversationId: wlConversations.conversationId })
        .from(wlConversations)
        .where(and(eq(wlConversations.customerOneId, one), eq(wlConversations.customerTwoId, two)))
        .limit(1)
    return findConversation(row.conversationId, customerId)
}

// Messages list: conversations with at least one message, latest message first.
// search: the other person's / organization's name; cursor: last_message_id of the previous page's last row
const listConversations = async (customerId, { search, cursor, limit }) => db
    .select({
        conversationId: wlConversations.conversationId,
        lastMessageId: wlConversations.lastMessageId,
        unreadCount: sql`${unreadOf(customerId)}`.mapWith(Number),
        otherId: wlCustomers.customerId,
        otherType: wlCustomers.customerType,
        otherName: sql`${customerName}`.mapWith(String),
        otherImage: wlCustomers.profileImage,
        otherVerificationStatus: wlCustomers.verificationStatus,
        otherLastSeenAt: wlCustomerPresence.lastSeenAt,
        ...messageFields,
    })
    .from(wlConversations)
    .innerJoin(wlCustomers, sql`${wlCustomers.customerId} = ${otherIdOf(customerId)}`)
    .innerJoin(wlMessages, eq(wlMessages.messageId, wlConversations.lastMessageId))
    .leftJoin(wlCustomerPresence, eq(wlCustomerPresence.customerId, wlCustomers.customerId))
    .where(and(
        memberOf(customerId),
        isNotNull(wlConversations.lastMessageId),
        search ? sql`${customerName} LIKE ${like(search)}` : undefined,
        cursor ? lt(wlConversations.lastMessageId, cursor) : undefined,
    ))
    .orderBy(desc(wlConversations.lastMessageId))
    .limit(limit + 1)

// Unread messages in all the customer's conversations (home page message count)
const countUnread = async (customerId) => {
    const [row] = await db
        .select({ total: sql`COALESCE(SUM(${unreadOf(customerId)}), 0)`.mapWith(Number) })
        .from(wlConversations)
        .where(memberOf(customerId))
    return row.total
}

// ---------- Messages ----------

// One page of a conversation, returned oldest first:
// before = older than this message (scrolling up), after = newer than this message (checking for new ones), else the latest
const listMessages = async (conversationId, { before, after, limit }) => {
    const rows = await db
        .select(messageFields)
        .from(wlMessages)
        .where(and(
            eq(wlMessages.conversationId, conversationId),
            before ? lt(wlMessages.messageId, before) : undefined,
            after ? gt(wlMessages.messageId, after) : undefined,
        ))
        .orderBy(after ? asc(wlMessages.messageId) : desc(wlMessages.messageId))
        .limit(limit + 1)
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    return { messages: after ? page : page.reverse(), hasMore }
}

// Saves the message, moves the conversation up and marks it read for the sender
const addMessage = async (conversationId, senderId, values) => db.transaction(async (tx) => {
    const [result] = await tx.insert(wlMessages).values({ conversationId, senderId, ...values, createdAt: sql`NOW()` })
    const messageId = result.insertId
    await tx.update(wlConversations)
        .set({
            lastMessageId: messageId,
            updatedAt: sql`NOW()`,
            oneLastReadId: sql`IF(${wlConversations.customerOneId} = ${senderId}, ${messageId}, ${wlConversations.oneLastReadId})`,
            twoLastReadId: sql`IF(${wlConversations.customerTwoId} = ${senderId}, ${messageId}, ${wlConversations.twoLastReadId})`,
        })
        .where(eq(wlConversations.conversationId, conversationId))
    const [message] = await tx.select(messageFields).from(wlMessages).where(eq(wlMessages.messageId, messageId)).limit(1)
    return message
})

// Marks the conversation read up to messageId for the customer (never moves back)
const markRead = async (conversationId, customerId, messageId) => db
    .update(wlConversations)
    .set({
        oneLastReadId: sql`IF(${isOne(customerId)}, GREATEST(${wlConversations.oneLastReadId}, ${messageId}), ${wlConversations.oneLastReadId})`,
        twoLastReadId: sql`IF(${isOne(customerId)}, ${wlConversations.twoLastReadId}, GREATEST(${wlConversations.twoLastReadId}, ${messageId}))`,
    })
    .where(eq(wlConversations.conversationId, conversationId))

module.exports = {
    findMember,
    touchPresence,
    findConversation,
    findOrCreateConversation,
    listConversations,
    countUnread,
    listMessages,
    addMessage,
    markRead,
}
