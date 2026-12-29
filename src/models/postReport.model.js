const { and, asc, eq, sql } = require('drizzle-orm')
const db = require('../config/drizzle')
const { wlPosts } = require('../schema/wl-posts')
const { wlCustomers } = require('../schema/wl-customers')
const { wlCustomerFollows } = require('../schema/wl-customer-follows')
const { wlPostReports } = require('../schema/wl-post-reports')
const { wlReportReasons } = require('../schema/wl-report-reasons')

const reasonFields = { reasonId: wlReportReasons.reasonId, reasonName: wlReportReasons.reasonName }

// Active report reasons in admin order
const findActiveReasons = async () => db
    .select(reasonFields)
    .from(wlReportReasons)
    .where(eq(wlReportReasons.status, '1'))
    .orderBy(asc(wlReportReasons.sortOrder), asc(wlReportReasons.reasonId))

const findActiveReason = async (reasonId) => {
    const [reason] = await db.select(reasonFields).from(wlReportReasons)
        .where(and(eq(wlReportReasons.reasonId, reasonId), eq(wlReportReasons.status, '1')))
        .limit(1)
    return reason || null
}

// Active post with its author, whether the viewer may see it, and whether the viewer has already reported it.
// Visibility: public = everyone, followers_only = the author's followers, only_me = the author.
const findPostForReport = async (postId, viewerId) => {
    const [post] = await db
        .select({
            postId: wlPosts.postId,
            authorId: wlPosts.customerId,
            authorFirstName: wlCustomers.firstName,
            authorLastName: wlCustomers.lastName,
            authorOrganizationName: wlCustomers.organizationName,
            authorType: wlCustomers.customerType,
            canView: sql`(${wlPosts.visibility} = 'public' OR ${wlPosts.customerId} = ${viewerId}
                OR (${wlPosts.visibility} = 'followers_only' AND EXISTS (
                    SELECT 1 FROM ${wlCustomerFollows}
                    WHERE ${wlCustomerFollows.followerId} = ${viewerId} AND ${wlCustomerFollows.followingId} = ${wlPosts.customerId})))`.mapWith(Boolean),
            alreadyReported: sql`EXISTS (
                SELECT 1 FROM ${wlPostReports}
                WHERE ${wlPostReports.postId} = ${wlPosts.postId} AND ${wlPostReports.reporterId} = ${viewerId})`.mapWith(Boolean),
        })
        .from(wlPosts)
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlPosts.customerId))
        .where(and(eq(wlPosts.postId, postId), eq(wlPosts.status, '1')))
        .limit(1)

    return post || null
}

// Saves the report; returns null when this customer has already reported the post
const addReport = async (report) => {
    try {
        const [result] = await db.insert(wlPostReports).values({ ...report, status: 'pending', createdAt: sql`NOW()` })
        return result.insertId
    } catch (error) {
        if ((error.cause || error).code === 'ER_DUP_ENTRY') return null
        throw error
    }
}

module.exports = { findActiveReasons, findActiveReason, findPostForReport, addReport }
