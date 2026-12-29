const { z } = require('zod')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { findPlanCustomer } = require('./plan.controller')
const supportModel = require('../../models/support.model')

const { optionalText, choice, baseFields } = fields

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
                    parent_id: faq.parentId,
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

module.exports = { SUPPORT_TOPICS, getHelpSupport, getLegalPages }
