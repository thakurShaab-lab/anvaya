const crypto = require('crypto')
const fs = require('fs/promises')
const path = require('path')
const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { resolveMediaUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { findPlanCustomer } = require('./plan.controller')
const { cleanText } = require('./register.validation')
const { MEDIA_FIELDS } = require('./portfolioMedia.controller')
const supportModel = require('../../models/support.model')

const { id, integer, optionalText, choice, withDefault, baseFields } = fields

// Help topics on the "Help & Support" screen (static for now)
const SUPPORT_TOPICS = [
    { key: 'contact_support', title: 'Contact Support', subtitle: 'Replies within 24 hrs', icon: 'headset' },
    { key: 'report_problem', title: 'Report a Problem', subtitle: 'App or account issue', icon: 'bug' },
    { key: 'payment_issues', title: 'Payment Issues', subtitle: 'Refunds, failed payments', icon: 'payment' },
    { key: 'application_issues', title: 'Application Issues', subtitle: 'Submissions, status', icon: 'alert' },
]

const helpSchema = z.strictObject({
    ...baseFields,
    // "How can we help?" search box: filters the FAQs by question / answer
    search: optionalText('Search', 100),
})

// "Help & Support": static help topics and the active FAQs from wl_faq (talent and organization)
const getHelpSupport = async (req, res) => {
    const result = helpSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data

    try {
        const customer = await findPlanCustomer(req, res, data)
        if (!customer) return undefined

        const faqs = await supportModel.findFaqs(data.search)

        return res.status(200).json({
            success: true,
            message: faqs.length || !data.search ? 'Help & support fetched successfully' : 'No FAQs match your search',
            data: {
                search: data.search,
                topics: SUPPORT_TOPICS,
                faqs: faqs.map((faq) => ({
                    faq_id: faq.faqId,
                    question: faq.question,
                    answer: faq.answer,
                })),
                faqs_count: faqs.length,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Help & support fetch')
    }
}

// "Legal & About" tabs: the wl_cms_pages row of each tab, by friendly_url (first one found)
const LEGAL_PAGES = [
    { key: 'terms', label: 'Terms', title: 'Terms & Conditions', friendlyUrls: ['terms-and-conditions', 'terms-conditions', 'terms'] },
    { key: 'privacy', label: 'Privacy', title: 'Privacy Policy', friendlyUrls: ['privacy-policy', 'privacy'] },
    { key: 'about', label: 'About', title: 'About ANVAYA', friendlyUrls: ['about-us', 'about'] },
]
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const legalSchema = z.strictObject({
    app_id: baseFields.app_id,
    device_id: baseFields.device_id,
    // terms | privacy | about
    page: choice('Page', ['terms', 'privacy', 'about']),
    // Optional and not used: the same call works before and after login
    customer_id: z.unknown().optional(),
})

// "2026-10-01 10:00:00" -> "Last updated 1 October 2026"
const lastUpdatedText = (value) => {
    const [year, month, day] = String(value ?? '').slice(0, 10).split('-').map(Number)
    return year && month && day ? `Last updated ${day} ${MONTH_NAMES[month - 1]} ${year}` : null
}

// POST /legal-pages: one page (terms, privacy or about) from wl_cms_pages
// (common: talent, organization and before login; app_id, device_id and page only)
const getLegalPages = async (req, res) => {
    const result = legalSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const page = LEGAL_PAGES.find((item) => item.key === result.data.page)
        const rows = await supportModel.findCmsPages(page.friendlyUrls)
        const row = page.friendlyUrls.map((url) => rows.find((item) => item.friendlyUrl === url)).find(Boolean)
        if (!row) return sendError(res, 404, 'Page not found', 'page')

        return res.status(200).json({
            success: true,
            message: `${page.title} fetched successfully`,
            data: {
                page: page.key,
                label: page.label,
                title: row.pageName || page.title,
                // HTML from the admin editor
                content: row.content,
                short_description: row.shortDescription,
                last_updated: row.updatedAt ? String(row.updatedAt).slice(0, 19) : null,
                last_updated_text: lastUpdatedText(row.updatedAt),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Legal pages')
    }
}

// ---------- Support tickets ----------

const TICKET_DIR = 'support'
const SCREENSHOT_MAX_MB = 10
const RESPONSE_TIME_TEXT = 'Average response time is under 24 hours.'
const TICKET_CATEGORIES = [
    { value: 'payments', label: 'Payments' },
    { value: 'account', label: 'Account' },
    { value: 'applications', label: 'Applications' },
    { value: 'auditions', label: 'Auditions' },
    { value: 'other', label: 'Other' },
]
const TICKET_STATUSES = { open: 'Open', in_progress: 'In Progress', resolved: 'Resolved', closed: 'Closed' }

const ticketText = (label, min, max) => z.string({ error: `${label} is required` })
    .transform(cleanText)
    .pipe(z.string()
        .min(1, `${label} is required`)
        .min(min, `${label} must be at least ${min} characters`)
        .max(max, `${label} must be ${max} characters or less`))

const createTicketSchema = z.strictObject({
    ...baseFields,
    category: choice('Category', TICKET_CATEGORIES.map((category) => category.value)),
    subject: ticketText('Subject', 5, 150),
    description: ticketText('Description', 10, 2000),
})
const ticketListSchema = z.strictObject({
    ...baseFields,
    status: z.preprocess((value) => (value === '' || value === null ? undefined : value), choice('Status', Object.keys(TICKET_STATUSES)).optional()),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
})
const ticketSchema = z.strictObject({ ...baseFields, ticket_id: id('Ticket ID') })
const ticketFormSchema = z.strictObject({ ...baseFields })

// 2214 -> "#ANV-2214" (at least 4 digits)
const ticketNumber = (ticketId) => `#ANV-${String(ticketId).padStart(4, '0')}`

const ticketData = async (req, ticket) => ({
    ticket_id: ticket.ticketId,
    ticket_number: ticketNumber(ticket.ticketId),
    category: ticket.category,
    category_label: TICKET_CATEGORIES.find((category) => category.value === ticket.category)?.label ?? ticket.category,
    subject: ticket.subject,
    description: ticket.description,
    screenshot: ticket.screenshot ? await resolveMediaUrl(req, TICKET_DIR, ticket.screenshot, null, env.staticFileBaseUrl) : null,
    status: ticket.status,
    status_label: TICKET_STATUSES[ticket.status],
    admin_reply: ticket.adminReply,
    created_at: ticket.createdAt,
    updated_at: ticket.updatedAt,
    resolved_at: ticket.resolvedAt,
})

// Checks the uploaded screenshot (size, real image content) and moves it into uploads/support; returns { error } or { fileName }
const saveScreenshot = async (file) => {
    if (!file) return { fileName: null }
    if (file.size > SCREENSHOT_MAX_MB * 1024 * 1024) return { error: [400, `Screenshot must be ${SCREENSHOT_MAX_MB} MB or smaller`, 'screenshot'] }

    const handle = await fs.open(file.path, 'r')
    const start = Buffer.alloc(16)
    const { bytesRead } = await handle.read(start, 0, 16, 0).finally(() => handle.close())
    const extension = bytesRead === 16 ? MEDIA_FIELDS.photos.detect(start) : null
    if (!extension) return { error: [400, 'Screenshot must be a valid JPG, PNG, WEBP or HEIC image', 'screenshot'] }

    const fileName = `${crypto.randomBytes(16).toString('hex')}.${extension}`
    await fs.rename(file.path, path.join(env.uploadDir, TICKET_DIR, fileName))
    return { fileName }
}

// POST /support/ticket/form: categories and the response time note of the Support Ticket screen
const getTicketForm = async (req, res) => {
    const result = ticketFormSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const customer = await findPlanCustomer(req, res, result.data)
        if (!customer) return undefined

        return res.status(200).json({
            success: true,
            message: 'Support ticket form fetched successfully',
            data: {
                categories: TICKET_CATEGORIES,
                subject_max_length: 150,
                description_max_length: 2000,
                screenshot: { max_size_mb: SCREENSHOT_MAX_MB, allowed_types: 'JPG, PNG, WEBP or HEIC' },
                response_time_text: RESPONSE_TIME_TEXT,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Support ticket form')
    }
}

// POST /support/ticket/create: category, subject, description, optional file "screenshot"
const createTicket = async (req, res) => {
    const result = createTicketSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const customer = await findPlanCustomer(req, res, data)
        if (!customer) return undefined

        const screenshot = await saveScreenshot(req.file)
        if (screenshot.error) return sendError(res, ...screenshot.error)

        const ticket = await supportModel.createTicket(data.customer_id, {
            category: data.category,
            subject: data.subject,
            description: data.description,
            screenshot: screenshot.fileName,
        })
        logger.info('Support ticket created', { ticketId: ticket.ticketId, customerId: data.customer_id })

        return res.status(200).json({
            success: true,
            message: `Your ticket ${ticketNumber(ticket.ticketId)} has been submitted. ${RESPONSE_TIME_TEXT}`,
            data: await ticketData(req, ticket),
        })
    } catch (error) {
        return handleServerError(res, error, 'Support ticket create')
    }
}

// POST /support/tickets: the customer's tickets (status filter, page, limit)
const listTickets = async (req, res) => {
    const result = ticketListSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const customer = await findPlanCustomer(req, res, data)
        if (!customer) return undefined

        const { rows, total } = await supportModel.listTickets(data.customer_id, {
            status: data.status,
            limit: data.limit,
            offset: (data.page - 1) * data.limit,
        })
        return res.status(200).json({
            success: true,
            message: total ? 'Support tickets fetched successfully' : 'No support tickets yet',
            data: {
                total,
                page: data.page,
                limit: data.limit,
                total_pages: Math.ceil(total / data.limit),
                tickets: await Promise.all(rows.map((ticket) => ticketData(req, ticket))),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Support tickets fetch')
    }
}

// POST /support/ticket/details: ticket_id
const getTicketDetails = async (req, res) => {
    const result = ticketSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const customer = await findPlanCustomer(req, res, data)
        if (!customer) return undefined

        const ticket = await supportModel.findTicket(data.ticket_id, data.customer_id)
        if (!ticket) return sendError(res, 404, 'Support ticket not found', 'ticket_id')
        return res.status(200).json({ success: true, message: 'Support ticket fetched successfully', data: await ticketData(req, ticket) })
    } catch (error) {
        return handleServerError(res, error, 'Support ticket details')
    }
}

module.exports = {
    SUPPORT_TOPICS,
    TICKET_DIR,
    SCREENSHOT_MAX_MB,
    getHelpSupport,
    getLegalPages,
    getTicketForm,
    createTicket,
    listTickets,
    getTicketDetails,
}
