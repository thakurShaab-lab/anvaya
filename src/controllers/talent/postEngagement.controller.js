const { z } = require('zod')
const logger = require('../../utils/logger')
const env = require('../../config/env')
const { resolveImageUrl, resolveMediaUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { findPlanCustomer } = require('./plan.controller')
const { cleanText } = require('./register.validation')
const { PORTFOLIO_MEDIA_DIR } = require('./portfolioMedia.controller')
const engagementModel = require('../../models/postEngagement.model')
const postModel = require('../../models/talent/post.model')
const profileModel = require('../../models/talent/profile.model')

const { id, integer, withDefault, baseFields } = fields
const optional = (schema) => z.preprocess((value) => (value === '' || value === null ? undefined : value), schema.optional())

// Same limit as Instagram captions / comments
const COMMENT_MAX = 2200
const CUSTOMER_IMAGE_DIR = 'customers'

// ---------- Request schemas ----------

const page = {
    // The next_cursor of the previous page
    cursor: optional(id('Cursor')),
    limit: withDefault('20', integer('Limit', 1, 50)),
}

const commentText = z.string({ error: 'Comment is required' })
    .transform(cleanText)
    .pipe(z.string().min(1, 'Comment is required').max(COMMENT_MAX, `Comment must be ${COMMENT_MAX} characters or less`))

const feedSchema = z.strictObject({ ...baseFields, ...page })
const postSchema = z.strictObject({ ...baseFields, post_id: id('Post ID') })
const postPageSchema = z.strictObject({ ...baseFields, post_id: id('Post ID'), ...page })
const commentSchema = z.strictObject({ ...baseFields, comment_id: id('Comment ID') })
const commentPageSchema = z.strictObject({ ...baseFields, comment_id: id('Comment ID'), ...page })
const addCommentSchema = z.strictObject({
    ...baseFields,
    post_id: id('Post ID'),
    comment: commentText,
    // Reply: the comment being replied to
    parent_comment_id: optional(id('Parent comment ID')),
})
const editCommentSchema = z.strictObject({ ...baseFields, comment_id: id('Comment ID'), comment: commentText })
const listCommentsSchema = z.strictObject({
    ...baseFields,
    post_id: id('Post ID'),
    // Replies of this top-level comment; without it, the top-level comments
    parent_comment_id: optional(id('Parent comment ID')),
    ...page,
})

// ---------- Helpers ----------

const parse = (schema, req, res) => {
    const result = schema.safeParse(req.body ?? {})
    if (!result.success) {
        sendBadRequest(res, result.error)
        return null
    }
    return result.data
}

const displayName = (person) => (person.customerType === '2' && person.organizationName
    ? person.organizationName
    : [person.firstName, person.lastName].filter(Boolean).join(' '))

// Instagram style: "now", "5m", "2h", "3d", "4w"
const timeAgo = (seconds) => {
    const value = Math.max(0, seconds || 0)
    if (value < 60) return 'now'
    if (value < 3600) return `${Math.floor(value / 60)}m`
    if (value < 86400) return `${Math.floor(value / 3600)}h`
    if (value < 604800) return `${Math.floor(value / 86400)}d`
    return `${Math.floor(value / 604800)}w`
}

// The logged-in talent / organization and a post they may see. Sends the error and returns null otherwise.
const loadPost = async (req, res, data) => {
    if (!(await findPlanCustomer(req, res, data))) return null
    const post = await engagementModel.findPost(data.post_id, data.customer_id)
    if (!post || !post.canView) {
        sendError(res, 404, 'Post not found', 'post_id')
        return null
    }
    return post
}

// The logged-in talent / organization and a comment on a post they may see
const loadComment = async (req, res, data) => {
    if (!(await findPlanCustomer(req, res, data))) return null
    const comment = await engagementModel.findComment(data.comment_id, data.customer_id)
    if (!comment || !comment.canView) {
        sendError(res, 404, 'Comment not found', 'comment_id')
        return null
    }
    return comment
}

// One page of a cursor list (the model reads limit + 1 rows)
const pageOf = (rows, limit, cursorKey) => {
    const hasMore = rows.length > limit
    const items = rows.slice(0, limit)
    return { items, hasMore, nextCursor: hasMore ? items.at(-1)[cursorKey] : null }
}

const personData = async (req, person, viewerId) => ({
    customer_id: person.customerId,
    customer_type: person.customerType,
    name: displayName(person),
    city: person.city,
    profile_image: await resolveImageUrl(req, CUSTOMER_IMAGE_DIR, person.profileImage),
    is_following: person.isFollowing,
    is_you: person.customerId === viewerId,
})

// The comment author and the post owner may delete; only the author may edit
const commentData = async (req, comment, viewerId, postOwnerId) => ({
    comment_id: comment.commentId,
    post_id: comment.postId,
    parent_comment_id: comment.parentCommentId,
    comment: comment.comment,
    author: {
        customer_id: comment.authorId,
        customer_type: comment.authorType,
        name: displayName({
            customerType: comment.authorType,
            organizationName: comment.authorOrganizationName,
            firstName: comment.authorFirstName,
            lastName: comment.authorLastName,
        }),
        profile_image: await resolveImageUrl(req, CUSTOMER_IMAGE_DIR, comment.authorProfileImage),
    },
    likes_count: comment.likesCount,
    is_liked: comment.isLiked,
    // Replies are one level deep: only top-level comments have replies
    replies_count: comment.parentCommentId ? 0 : comment.repliesCount,
    is_edited: Boolean(comment.updatedAt),
    created_at: String(comment.createdAt).slice(0, 19),
    time_ago: timeAgo(comment.ageSeconds),
    can_edit: comment.authorId === viewerId,
    can_delete: comment.authorId === viewerId || postOwnerId === viewerId,
})

const sendCounts = async (res, message, postId, viewerId) => {
    const counts = await engagementModel.findPostCounts(postId, viewerId)
    return res.status(200).json({
        success: true,
        message,
        data: { post_id: postId, is_liked: counts.isLiked, likes_count: counts.likesCount, comments_count: counts.commentsCount },
    })
}

// ---------- Post likes ----------

// POST /post/like: like a post (a repeated like changes nothing)
const likePost = async (req, res) => {
    const data = parse(postSchema, req, res)
    if (!data) return null
    try {
        if (!(await loadPost(req, res, data))) return null
        await engagementModel.likePost(data.post_id, data.customer_id)
        return sendCounts(res, 'Post liked', data.post_id, data.customer_id)
    } catch (error) {
        return handleServerError(res, error, 'Post like')
    }
}

// POST /post/unlike: remove the like (nothing to remove is not an error)
const unlikePost = async (req, res) => {
    const data = parse(postSchema, req, res)
    if (!data) return null
    try {
        if (!(await loadPost(req, res, data))) return null
        await engagementModel.unlikePost(data.post_id, data.customer_id)
        return sendCounts(res, 'Post unliked', data.post_id, data.customer_id)
    } catch (error) {
        return handleServerError(res, error, 'Post unlike')
    }
}

// POST /post/likes: people who liked the post, newest first
const listPostLikes = async (req, res) => {
    const data = parse(postPageSchema, req, res)
    if (!data) return null
    try {
        if (!(await loadPost(req, res, data))) return null
        const [rows, counts] = await Promise.all([
            engagementModel.listPostLikes(data.post_id, data.customer_id, data),
            engagementModel.findPostCounts(data.post_id, data.customer_id),
        ])
        const { items, hasMore, nextCursor } = pageOf(rows, data.limit, 'likeId')

        return res.status(200).json({
            success: true,
            message: counts.likesCount ? 'Likes fetched successfully' : 'No likes yet',
            data: {
                post_id: data.post_id,
                likes_count: counts.likesCount,
                is_liked: counts.isLiked,
                users: await Promise.all(items.map((person) => personData(req, person, data.customer_id))),
                has_more: hasMore,
                next_cursor: nextCursor,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Post likes')
    }
}

// ---------- Comments ----------

// POST /post/comment/add: comment, or reply with parent_comment_id (a reply to a reply goes under the top-level comment)
const addComment = async (req, res) => {
    const data = parse(addCommentSchema, req, res)
    if (!data) return null
    try {
        const post = await loadPost(req, res, data)
        if (!post) return null

        let parentCommentId = null
        if (data.parent_comment_id) {
            const parent = await engagementModel.findComment(data.parent_comment_id, data.customer_id)
            if (!parent || parent.postId !== data.post_id) return sendError(res, 404, 'Comment not found', 'parent_comment_id')
            parentCommentId = parent.parentCommentId ?? parent.commentId
        }

        const commentId = await engagementModel.addComment({
            postId: data.post_id,
            customerId: data.customer_id,
            parentCommentId,
            comment: data.comment,
        })
        logger.info('Post comment added', { postId: data.post_id, commentId, customerId: data.customer_id })

        const [comment, counts] = await Promise.all([
            engagementModel.findCommentView(commentId, data.customer_id),
            engagementModel.findPostCounts(data.post_id, data.customer_id),
        ])
        return res.status(200).json({
            success: true,
            message: parentCommentId ? 'Reply added' : 'Comment added',
            data: {
                comment: await commentData(req, comment, data.customer_id, post.authorId),
                comments_count: counts.commentsCount,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Post comment')
    }
}

// POST /post/comment/edit: only the comment's author
const editComment = async (req, res) => {
    const data = parse(editCommentSchema, req, res)
    if (!data) return null
    try {
        const comment = await loadComment(req, res, data)
        if (!comment) return null
        if (comment.authorId !== data.customer_id) return sendError(res, 403, 'You can edit only your own comments', 'comment_id')

        await engagementModel.updateComment(data.comment_id, data.customer_id, data.comment)
        const updated = await engagementModel.findCommentView(data.comment_id, data.customer_id)
        return res.status(200).json({
            success: true,
            message: 'Comment updated',
            data: { comment: await commentData(req, updated, data.customer_id, comment.postOwnerId) },
        })
    } catch (error) {
        return handleServerError(res, error, 'Comment edit')
    }
}

// POST /post/comment/delete: the comment's author or the post's owner; deletes its replies and likes too
const deleteComment = async (req, res) => {
    const data = parse(commentSchema, req, res)
    if (!data) return null
    try {
        const comment = await loadComment(req, res, data)
        if (!comment) return null
        if (comment.authorId !== data.customer_id && comment.postOwnerId !== data.customer_id) {
            return sendError(res, 403, 'You cannot delete this comment', 'comment_id')
        }

        await engagementModel.deleteComment(data.comment_id)
        logger.info('Post comment deleted', { postId: comment.postId, commentId: data.comment_id, customerId: data.customer_id })
        const counts = await engagementModel.findPostCounts(comment.postId, data.customer_id)
        return res.status(200).json({
            success: true,
            message: 'Comment deleted',
            data: { comment_id: data.comment_id, post_id: comment.postId, comments_count: counts.commentsCount },
        })
    } catch (error) {
        return handleServerError(res, error, 'Comment delete')
    }
}

// POST /post/comments: top-level comments or the replies of parent_comment_id, oldest first
const listComments = async (req, res) => {
    const data = parse(listCommentsSchema, req, res)
    if (!data) return null
    try {
        const post = await loadPost(req, res, data)
        if (!post) return null

        if (data.parent_comment_id) {
            const parent = await engagementModel.findComment(data.parent_comment_id, data.customer_id)
            if (!parent || parent.postId !== data.post_id || parent.parentCommentId) {
                return sendError(res, 404, 'Comment not found', 'parent_comment_id')
            }
        }

        const [rows, counts] = await Promise.all([
            engagementModel.listComments(data.post_id, data.parent_comment_id, data.customer_id, data),
            engagementModel.findPostCounts(data.post_id, data.customer_id),
        ])
        const { items, hasMore, nextCursor } = pageOf(rows, data.limit, 'commentId')

        return res.status(200).json({
            success: true,
            message: items.length ? 'Comments fetched successfully' : 'No comments yet',
            data: {
                post_id: data.post_id,
                parent_comment_id: data.parent_comment_id ?? null,
                comments_count: counts.commentsCount,
                likes_count: counts.likesCount,
                is_liked: counts.isLiked,
                comments: await Promise.all(items.map((comment) => commentData(req, comment, data.customer_id, post.authorId))),
                has_more: hasMore,
                next_cursor: nextCursor,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Post comments')
    }
}

// POST /post/counts: live likes / comments counts of a post
const getPostCounts = async (req, res) => {
    const data = parse(postSchema, req, res)
    if (!data) return null
    try {
        if (!(await loadPost(req, res, data))) return null
        return sendCounts(res, 'Post counts fetched successfully', data.post_id, data.customer_id)
    } catch (error) {
        return handleServerError(res, error, 'Post counts')
    }
}

// ---------- Comment likes ----------

const sendCommentCounts = async (res, message, comment, viewerId) => {
    const counts = await engagementModel.findCommentCounts(comment.commentId, viewerId)
    return res.status(200).json({
        success: true,
        message,
        data: { comment_id: comment.commentId, post_id: comment.postId, is_liked: counts.isLiked, likes_count: counts.likesCount },
    })
}

// POST /post/comment/like
const likeComment = async (req, res) => {
    const data = parse(commentSchema, req, res)
    if (!data) return null
    try {
        const comment = await loadComment(req, res, data)
        if (!comment) return null
        await engagementModel.likeComment(data.comment_id, data.customer_id)
        return sendCommentCounts(res, 'Comment liked', comment, data.customer_id)
    } catch (error) {
        return handleServerError(res, error, 'Comment like')
    }
}

// POST /post/comment/unlike
const unlikeComment = async (req, res) => {
    const data = parse(commentSchema, req, res)
    if (!data) return null
    try {
        const comment = await loadComment(req, res, data)
        if (!comment) return null
        await engagementModel.unlikeComment(data.comment_id, data.customer_id)
        return sendCommentCounts(res, 'Comment unliked', comment, data.customer_id)
    } catch (error) {
        return handleServerError(res, error, 'Comment unlike')
    }
}

// POST /post/comment/likes: people who liked the comment, newest first
const listCommentLikes = async (req, res) => {
    const data = parse(commentPageSchema, req, res)
    if (!data) return null
    try {
        const comment = await loadComment(req, res, data)
        if (!comment) return null
        const [rows, counts] = await Promise.all([
            engagementModel.listCommentLikes(data.comment_id, data.customer_id, data),
            engagementModel.findCommentCounts(data.comment_id, data.customer_id),
        ])
        const { items, hasMore, nextCursor } = pageOf(rows, data.limit, 'likeId')

        return res.status(200).json({
            success: true,
            message: counts.likesCount ? 'Likes fetched successfully' : 'No likes yet',
            data: {
                comment_id: data.comment_id,
                post_id: comment.postId,
                likes_count: counts.likesCount,
                is_liked: counts.isLiked,
                users: await Promise.all(items.map((person) => personData(req, person, data.customer_id))),
                has_more: hasMore,
                next_cursor: nextCursor,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Comment likes')
    }
}

// ---------- Feed ----------

// POST /post/feed: other talents' posts the logged-in talent / organization may see, newest first
const getPostFeed = async (req, res) => {
    const data = parse(feedSchema, req, res)
    if (!data) return null
    try {
        if (!(await findPlanCustomer(req, res, data))) return null
        const { items, hasMore, nextCursor } = pageOf(await postModel.listFeed(data.customer_id, data), data.limit, 'postId')

        // "Carnatic Vocalist": the author's first specialization, else first skill (as on the talent profile)
        const authorIds = [...new Set(items.map((post) => post.authorId))]
        const skills = await Promise.all(authorIds.map((authorId) => profileModel.findSkills(authorId)))
        const specialization = Object.fromEntries(authorIds.map((authorId, index) => [
            authorId,
            skills[index].specializations[0]?.name || skills[index].skills[0]?.name || null,
        ]))

        const posts = await Promise.all(items.map(async (post) => ({
            post_id: post.postId,
            author: {
                customer_id: post.authorId,
                name: [post.authorFirstName, post.authorLastName].filter(Boolean).join(' '),
                profile_image: await resolveImageUrl(req, CUSTOMER_IMAGE_DIR, post.authorProfileImage),
                specialization: specialization[post.authorId],
                is_following: post.isFollowing,
            },
            description: post.description,
            location: post.location,
            visibility: post.visibility,
            media: await Promise.all(post.media.map(async (item) => ({
                id: item.id,
                // 0 = image, 1 = video
                media_type: Number(item.mediaType),
                url: item.mediaType === '0'
                    ? await resolveImageUrl(req, PORTFOLIO_MEDIA_DIR, item.fileName)
                    : await resolveMediaUrl(req, PORTFOLIO_MEDIA_DIR, item.fileName, null, env.staticFileBaseUrl),
            }))),
            likes_count: post.likesCount,
            comments_count: post.commentsCount,
            is_liked: post.isLiked,
            created_at: String(post.createdAt).slice(0, 19),
            time_ago: timeAgo(post.ageSeconds),
            share_url: `${env.shareBaseUrl}/post/${post.postId}`,
        })))

        return res.status(200).json({
            success: true,
            message: posts.length ? 'Posts fetched successfully' : 'No posts to show',
            data: { posts, has_more: hasMore, next_cursor: nextCursor },
        })
    } catch (error) {
        return handleServerError(res, error, 'Post feed')
    }
}

module.exports = {
    getPostFeed,
    likePost,
    unlikePost,
    listPostLikes,
    addComment,
    editComment,
    deleteComment,
    listComments,
    getPostCounts,
    likeComment,
    unlikeComment,
    listCommentLikes,
}
