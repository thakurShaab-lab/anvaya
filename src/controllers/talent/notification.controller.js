const { z } = require('zod')
const { findCustomer } = require('../../models/talent/experience.model')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const notificationModel = require('../../models/notification.model')

const { id, integer, choice, withDefault, baseFields } = fields
const optional = (schema) => z.preprocess((value) => (value === '' || value === null ? undefined : value), schema.optional())

const CUSTOMER_TYPES = ['1', '2'] // 1 = talent, 2 = organization
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const IST_OFFSET = 330 * 60000

// Screen tabs; value = wl_notifications.type ('all' = every type)
const TABS = [
    { value: 'all', label: 'All' },
    { value: 'opportunity', label: 'Opportunities' },
    { value: 'application', label: 'Applications' },
    { value: 'audition', label: 'Auditions' },
    { value: 'result', label: 'Results' },
    { value: 'plan', label: 'Plans' },
]
const TAB_VALUES = TABS.map((tab) => tab.value)

const listSchema = z.strictObject({
    ...baseFields,
    tab: withDefault('all', choice('Tab', TAB_VALUES)),
    // The next_cursor of the previous page
    cursor: optional(id('Cursor')),
    limit: withDefault('20', integer('Limit', 1, 50)),
})
const readSchema = z.strictObject({ ...baseFields, notification_id: id('Notification ID') })
const readAllSchema = z.strictObject({ ...baseFields, tab: withDefault('all', choice('Tab', TAB_VALUES)) })

// ---------- Helpers ----------

// Talent / organization account of the token, on its registered app / device; sends the error and returns false otherwise
const checkCustomer = async (req, res, data) => {
    let problem = null
    if (req.tokenCustomerId !== data.customer_id) problem = [403, 'You are not logged in to this account', 'customer_id']
    else {
        const customer = await findCustomer(data.customer_id)
        if (!customer || !CUSTOMER_TYPES.includes(customer.customerType)) problem = [404, 'Account not found', 'customer_id']
        else if (customer.status !== '1') problem = [403, 'Your account is inactive. Please contact support.', 'customer_id']
        else if (customer.appId !== data.app_id || customer.deviceId !== data.device_id) {
            problem = [403, 'This app / device is not registered for this account', 'device_id']
        }
    }
    if (!problem) return true
    sendError(res, ...problem)
    return false
}

// Stored date-times are India time: "2026-12-30 09:41:00" -> epoch ms
const toTime = (value) => new Date(`${String(value).slice(0, 19).replace(' ', 'T')}+05:30`).getTime()
const indiaDate = (time) => new Date(time + IST_OFFSET).toISOString().slice(0, 10)

// List header (Today / Yesterday / Earlier) and "10 min ago" / "3 hr ago" / "Yesterday" / "6 Oct" / "6 Oct 2025"
const whenText = (createdAt, now) => {
    const time = toTime(createdAt)
    const minutes = Math.max(0, Math.floor((now - time) / 60000))
    const day = indiaDate(time)
    const today = indiaDate(now)
    const yesterday = indiaDate(now - 86400000)
    const section = day === today ? 'Today' : day === yesterday ? 'Yesterday' : 'Earlier'

    let timeText
    if (minutes < 1) timeText = 'Just now'
    else if (minutes < 60) timeText = `${minutes} min ago`
    else if (section === 'Today') timeText = `${Math.floor(minutes / 60)} hr ago`
    else if (section === 'Yesterday') timeText = 'Yesterday'
    else {
        const [year, month, date] = day.split('-').map(Number)
        timeText = `${date} ${MONTHS[month - 1]}${day.slice(0, 4) === today.slice(0, 4) ? '' : ` ${year}`}`
    }
    return { section, timeText }
}

const unreadTabs = (counts) => {
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
    return {
        total,
        tabs: TABS.map((tab) => ({
            value: tab.value,
            label: tab.label,
            unread_count: tab.value === 'all' ? total : counts[tab.value] || 0,
        })),
    }
}

// Unread notifications of the customer (home page bell)
const countUnreadNotifications = async (customerId) => {
    const counts = await notificationModel.countUnread(customerId)
    return Object.values(counts).reduce((sum, count) => sum + count, 0)
}

// ---------- Controllers ----------

// POST /notifications: Notifications screen (tab, cursor, limit)
const listNotifications = async (req, res) => {
    const result = listSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await checkCustomer(req, res, data))) return undefined

        const type = data.tab === 'all' ? null : data.tab
        const [rows, counts] = await Promise.all([
            notificationModel.listNotifications(data.customer_id, { type, cursor: data.cursor, limit: data.limit }),
            notificationModel.countUnread(data.customer_id),
        ])
        const hasMore = rows.length > data.limit
        const items = rows.slice(0, data.limit)
        const now = Date.now()
        const { total, tabs } = unreadTabs(counts)

        return res.status(200).json({
            success: true,
            message: items.length ? 'Notifications fetched successfully' : 'No notifications yet',
            data: {
                unread_count: total,
                tabs,
                selected_tab: data.tab,
                // Newest first; show a header (section) where it changes
                notifications: items.map((item) => {
                    const { section, timeText } = whenText(item.createdAt, now)
                    return {
                        notification_id: item.notificationId,
                        type: item.type,
                        title: item.title,
                        message: item.message,
                        // What to open on tap: project -> opportunity details, application -> application status, post, plan
                        reference_type: item.referenceType,
                        reference_id: item.referenceId,
                        is_read: item.readAt !== null,
                        section,
                        time_text: timeText,
                        created_at: item.createdAt,
                    }
                }),
                has_more: hasMore,
                next_cursor: hasMore ? items.at(-1).notificationId : null,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Notifications fetch')
    }
}

// POST /notification/read: marks one notification read (on tap)
const readNotification = async (req, res) => {
    const result = readSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await checkCustomer(req, res, data))) return undefined

        const notification = await notificationModel.findNotification(data.notification_id, data.customer_id)
        if (!notification) return sendError(res, 404, 'Notification not found', 'notification_id')
        if (notification.readAt === null) await notificationModel.markRead(data.customer_id, { notificationId: data.notification_id })

        const { total, tabs } = unreadTabs(await notificationModel.countUnread(data.customer_id))
        return res.status(200).json({
            success: true,
            message: 'Notification marked as read',
            data: { notification_id: data.notification_id, is_read: true, unread_count: total, tabs },
        })
    } catch (error) {
        return handleServerError(res, error, 'Notification read')
    }
}

// POST /notifications/read-all: "Mark all read" (every notification, or only the given tab)
const readAllNotifications = async (req, res) => {
    const result = readAllSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await checkCustomer(req, res, data))) return undefined

        const updated = await notificationModel.markRead(data.customer_id, { type: data.tab === 'all' ? null : data.tab })
        const { total, tabs } = unreadTabs(await notificationModel.countUnread(data.customer_id))
        return res.status(200).json({
            success: true,
            message: updated ? 'All notifications marked as read' : 'No unread notifications',
            data: { marked_count: updated, unread_count: total, tabs },
        })
    } catch (error) {
        return handleServerError(res, error, 'Notifications read all')
    }
}

module.exports = {
    listNotifications,
    readNotification,
    readAllNotifications,
    countUnreadNotifications,
    checkCustomer,
}
