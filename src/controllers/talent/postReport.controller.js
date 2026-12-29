const { z } = require('zod')
const logger = require('../../utils/logger')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { findPlanCustomer } = require('./plan.controller')
const postReportModel = require('../../models/postReport.model')

const { id, optionalText, baseFields } = fields

const optionsSchema = z.strictObject({
    ...baseFields,
    post_id: id('Post ID'),
})

const reportSchema = z.strictObject({
    ...baseFields,
    post_id: id('Post ID'),
    // wl_report_reasons.reason_id (from report-options)
    reason_id: id('Reason ID'),
    // "Additional Information" (optional)
    details: optionalText('Additional information', 500),
})

const authorName = (post) => (post.authorType === '2' && post.authorOrganizationName
    ? post.authorOrganizationName
    : `${post.authorFirstName} ${post.authorLastName || ''}`.trim())

// Logged-in customer and a post they may see and report. Sends the error and returns null otherwise.
const loadReportablePost = async (req, res, data) => {
    const customer = await findPlanCustomer(req, res, data)
    if (!customer) return null

    const post = await postReportModel.findPostForReport(data.post_id, data.customer_id)
    if (!post || !post.canView) {
        sendError(res, 404, 'Post not found', 'post_id')
        return null
    }
    if (post.authorId === data.customer_id) {
        sendError(res, 400, 'You cannot report your own post', 'post_id')
        return null
    }
    return post
}

// "Report post" sheet: active reasons (wl_report_reasons) and the author's first name ("Rohan won't be notified")
const getReportOptions = async (req, res) => {
    const result = optionsSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const post = await loadReportablePost(req, res, result.data)
        if (!post) return undefined

        const reasons = await postReportModel.findActiveReasons()
        const firstName = post.authorType === '2' && post.authorOrganizationName ? post.authorOrganizationName : post.authorFirstName
        return res.status(200).json({
            success: true,
            message: 'Report options fetched successfully',
            data: {
                post_id: post.postId,
                author_name: authorName(post),
                note: `Your report is anonymous. ${firstName} won't be notified.`,
                already_reported: post.alreadyReported ? 1 : 0,
                reasons: reasons.map((reason) => ({ reason_id: reason.reasonId, reason_name: reason.reasonName })),
                details_max_length: 500,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Report options fetch')
    }
}

// Submits the report (anonymous to the post's author; reviewed by the admin)
const reportPost = async (req, res) => {
    const result = reportSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const data = result.data

    try {
        const post = await loadReportablePost(req, res, data)
        if (!post) return undefined
        if (post.alreadyReported) return sendError(res, 409, 'You have already reported this post', 'post_id')

        const reason = await postReportModel.findActiveReason(data.reason_id)
        if (!reason) return sendError(res, 400, 'Select a valid reason', 'reason_id')

        const reportId = await postReportModel.addReport({
            postId: data.post_id,
            reporterId: data.customer_id,
            reasonId: reason.reasonId,
            details: data.details,
        })
        if (!reportId) return sendError(res, 409, 'You have already reported this post', 'post_id')
        logger.info('Post reported', { reportId, postId: data.post_id, reasonId: reason.reasonId })

        return res.status(200).json({
            success: true,
            message: 'Thanks for letting us know. Our team will review this post.',
            data: {
                report_id: reportId,
                post_id: data.post_id,
                reason_id: reason.reasonId,
                reason_name: reason.reasonName,
                details: data.details,
                status: 'pending',
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Post report')
    }
}

module.exports = { getReportOptions, reportPost }
