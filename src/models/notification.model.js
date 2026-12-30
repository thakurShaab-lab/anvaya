const { and, desc, eq, isNull, lt, sql } = require('drizzle-orm')
const db = require('../config/drizzle')
const { wlNotifications } = require('../schema/wl-notifications')

// One page of the customer's notifications, newest first (limit + 1 rows to know if there is more)
const listNotifications = async (customerId, { type, cursor, limit }) => db
    .select({
        notificationId: wlNotifications.notificationId,
        type: wlNotifications.type,
        title: wlNotifications.title,
        message: wlNotifications.message,
        referenceType: wlNotifications.referenceType,
        referenceId: wlNotifications.referenceId,
        readAt: wlNotifications.readAt,
        createdAt: wlNotifications.createdAt,
    })
    .from(wlNotifications)
    .where(and(
        eq(wlNotifications.customerId, customerId),
        type ? eq(wlNotifications.type, type) : undefined,
        cursor ? lt(wlNotifications.notificationId, cursor) : undefined,
    ))
    .orderBy(desc(wlNotifications.notificationId))
    .limit(limit + 1)

// Unread notifications by type: { opportunity: 2, application: 1, ... }
const countUnread = async (customerId) => {
    const rows = await db
        .select({ type: wlNotifications.type, total: sql`COUNT(*)`.mapWith(Number) })
        .from(wlNotifications)
        .where(and(eq(wlNotifications.customerId, customerId), isNull(wlNotifications.readAt)))
        .groupBy(wlNotifications.type)

    return Object.fromEntries(rows.map((row) => [row.type, row.total]))
}

// Marks the customer's unread notifications read: one (notificationId) or all of a type / all
const markRead = async (customerId, { notificationId, type } = {}) => {
    const [result] = await db
        .update(wlNotifications)
        .set({ readAt: sql`NOW()` })
        .where(and(
            eq(wlNotifications.customerId, customerId),
            isNull(wlNotifications.readAt),
            notificationId ? eq(wlNotifications.notificationId, notificationId) : undefined,
            type ? eq(wlNotifications.type, type) : undefined,
        ))
    return result.affectedRows
}

const findNotification = async (notificationId, customerId) => {
    const [notification] = await db
        .select({ notificationId: wlNotifications.notificationId, readAt: wlNotifications.readAt })
        .from(wlNotifications)
        .where(and(eq(wlNotifications.notificationId, notificationId), eq(wlNotifications.customerId, customerId)))
        .limit(1)

    return notification || null
}

// rows: [{ customerId, type, title, message, referenceType, referenceId }]; tx: optional transaction
const createNotifications = async (rows, tx = db) => {
    if (!rows.length) return
    await tx.insert(wlNotifications).values(rows.map((row) => ({ ...row, createdAt: sql`NOW()` })))
}

module.exports = {
    listNotifications,
    countUnread,
    markRead,
    findNotification,
    createNotifications,
}
