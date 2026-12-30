const { and, asc, desc, eq, inArray, like, or, sql } = require('drizzle-orm')
const db = require('../config/drizzle')
const { wlFaq } = require('../schema/wl-faq')
const { wlCmsPages } = require('../schema/wl-cms-pages')
const { wlSupportTickets } = require('../schema/wl-support-tickets')

// "50%_off" -> "50\%\_off" so the search text is matched literally inside LIKE
const escapeLike = (text) => text.replace(/[\\%_]/g, (char) => `\\${char}`)

// Active FAQs (status '1') in admin order; search matches the question or the answer
const findFaqs = async (search) => db
    .select({
        faqId: wlFaq.faqId,
        question: wlFaq.faqQuestion,
        answer: wlFaq.faqAnswer,
    })
    .from(wlFaq)
    .where(and(
        eq(wlFaq.status, '1'),
        search
            ? or(like(wlFaq.faqQuestion, `%${escapeLike(search)}%`), like(wlFaq.faqAnswer, `%${escapeLike(search)}%`))
            : undefined,
    ))
    // FAQs without a sort order come after the ordered ones
    .orderBy(sql`${wlFaq.sortOrder} IS NULL`, asc(wlFaq.sortOrder), asc(wlFaq.faqId))
    .limit(200)

// Active CMS pages (status '1') with these friendly URLs
const findCmsPages = async (friendlyUrls) => db
    .select({
        friendlyUrl: wlCmsPages.friendlyUrl,
        pageName: wlCmsPages.pageName,
        content: wlCmsPages.pageDescription,
        shortDescription: wlCmsPages.pageShortDescription,
        updatedAt: wlCmsPages.pageUpdatedDate,
    })
    .from(wlCmsPages)
    .where(and(eq(wlCmsPages.status, '1'), inArray(wlCmsPages.friendlyUrl, friendlyUrls)))

// ---------- Support tickets ----------

const ticketFields = {
    ticketId: wlSupportTickets.ticketId,
    category: wlSupportTickets.category,
    subject: wlSupportTickets.subject,
    description: wlSupportTickets.description,
    screenshot: wlSupportTickets.screenshot,
    status: wlSupportTickets.status,
    adminReply: wlSupportTickets.adminReply,
    createdAt: wlSupportTickets.createdAt,
    updatedAt: wlSupportTickets.updatedAt,
    resolvedAt: wlSupportTickets.resolvedAt,
}

const findTicket = async (ticketId, customerId) => {
    const [ticket] = await db
        .select(ticketFields)
        .from(wlSupportTickets)
        .where(and(eq(wlSupportTickets.ticketId, ticketId), eq(wlSupportTickets.customerId, customerId)))
        .limit(1)
    return ticket || null
}

// values: { category, subject, description, screenshot }; returns the saved ticket
const createTicket = async (customerId, values) => {
    const [result] = await db.insert(wlSupportTickets).values({ customerId, ...values, createdAt: sql`NOW()` })
    return findTicket(result.insertId, customerId)
}

// The customer's tickets, newest first, with the total
const listTickets = async (customerId, { status, limit, offset }) => {
    const where = and(eq(wlSupportTickets.customerId, customerId), status ? eq(wlSupportTickets.status, status) : undefined)
    const [rows, [{ total }]] = await Promise.all([
        db.select(ticketFields).from(wlSupportTickets).where(where).orderBy(desc(wlSupportTickets.ticketId)).limit(limit).offset(offset),
        db.select({ total: sql`COUNT(*)`.mapWith(Number) }).from(wlSupportTickets).where(where),
    ])
    return { rows, total }
}

module.exports = { findFaqs, findCmsPages, findTicket, createTicket, listTickets }
