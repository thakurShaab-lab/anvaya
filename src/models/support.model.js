const { and, asc, eq, inArray, like, or, sql } = require('drizzle-orm')
const db = require('../config/drizzle')
const { wlFaq } = require('../schema/wl-faq')
const { wlCmsPages } = require('../schema/wl-cms-pages')

// "50%_off" -> "50\%\_off" so the search text is matched literally inside LIKE
const escapeLike = (text) => text.replace(/[\\%_]/g, (char) => `\\${char}`)

// Active FAQs (status '1') in admin order; search matches the question or the answer
const findFaqs = async (search) => db
    .select({
        faqId: wlFaq.faqId,
        parentId: wlFaq.faqParentId,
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

module.exports = { findFaqs, findCmsPages }
