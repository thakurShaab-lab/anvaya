const { and, asc, desc, eq, gt, isNull, lt, sql } = require('drizzle-orm')
const db = require('../config/drizzle')
const { wlPosts } = require('../schema/wl-posts')
const { wlCustomers } = require('../schema/wl-customers')
const { wlPostLikes } = require('../schema/wl-post-likes')
const { wlPostComments } = require('../schema/wl-post-comments')
const { wlCommentLikes } = require('../schema/wl-comment-likes')

// Visibility: public = everyone, followers_only = the author's followers, only_me = the author
const canViewPost = (viewerId) => sql`(wl_posts.visibility = 'public' OR wl_posts.customer_id = ${viewerId}
    OR (wl_posts.visibility = 'followers_only' AND EXISTS (
        SELECT 1 FROM wl_customer_follows AS viewer_follow
        WHERE viewer_follow.follower_id = ${viewerId} AND viewer_follow.following_id = wl_posts.customer_id)))`.mapWith(Boolean)

// Inserts the row, or does nothing when the unique key already exists (a repeated like); true = new row
const insertOnce = async (table, values) => {
    // INSERT IGNORE: affectedRows is 0 for a duplicate (ON DUPLICATE KEY UPDATE reports 1 with mysql2's FOUND_ROWS)
    const [result] = await db.insert(table).ignore().values({ ...values, createdAt: sql`NOW()` })
    return result.affectedRows === 1
}

// ---------- Posts ----------

// Active post and whether the viewer may see it (null when not found)
const findPost = async (postId, viewerId) => {
    const [post] = await db
        .select({ postId: wlPosts.postId, authorId: wlPosts.customerId, canView: canViewPost(viewerId) })
        .from(wlPosts)
        .where(and(eq(wlPosts.postId, postId), eq(wlPosts.status, '1')))
        .limit(1)
    return post || null
}

// Live counts of a post (comments include replies) and whether the viewer liked it
const findPostCounts = async (postId, viewerId) => {
    const [counts] = await db.execute(sql`SELECT
        (SELECT COUNT(*) FROM wl_post_likes WHERE post_id = ${postId}) AS likes_count,
        (SELECT COUNT(*) FROM wl_post_comments WHERE post_id = ${postId}) AS comments_count,
        EXISTS (SELECT 1 FROM wl_post_likes WHERE post_id = ${postId} AND customer_id = ${viewerId}) AS is_liked`)
    const row = counts[0]
    return { likesCount: Number(row.likes_count), commentsCount: Number(row.comments_count), isLiked: Number(row.is_liked) === 1 }
}

const likePost = (postId, customerId) => insertOnce(wlPostLikes, { postId, customerId })

const unlikePost = async (postId, customerId) => {
    const [result] = await db.delete(wlPostLikes)
        .where(and(eq(wlPostLikes.postId, postId), eq(wlPostLikes.customerId, customerId)))
    return result.affectedRows > 0
}

// ---------- People who liked (newest first; cursor = the last like_id of the previous page) ----------

const personColumns = (viewerId) => ({
    customerId: wlCustomers.customerId,
    customerType: wlCustomers.customerType,
    firstName: wlCustomers.firstName,
    lastName: wlCustomers.lastName,
    organizationName: wlCustomers.organizationName,
    profileImage: wlCustomers.profileImage,
    city: wlCustomers.city,
    isFollowing: sql`EXISTS (SELECT 1 FROM wl_customer_follows AS viewer_follow
        WHERE viewer_follow.follower_id = ${viewerId} AND viewer_follow.following_id = ${wlCustomers.customerId})`.mapWith(Boolean),
})

const listLikers = async (table, keyColumn, keyValue, viewerId, { cursor, limit }) => db
    .select({ likeId: table.likeId, likedAt: table.createdAt, ...personColumns(viewerId) })
    .from(table)
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, table.customerId))
    .where(and(eq(keyColumn, keyValue), cursor ? lt(table.likeId, cursor) : undefined))
    .orderBy(desc(table.likeId))
    // One extra row tells whether there is a next page
    .limit(limit + 1)

const listPostLikes = (postId, viewerId, page) => listLikers(wlPostLikes, wlPostLikes.postId, postId, viewerId, page)
const listCommentLikes = (commentId, viewerId, page) => listLikers(wlCommentLikes, wlCommentLikes.commentId, commentId, viewerId, page)

// ---------- Comments ----------

// A comment with its post (owner, whether the viewer may see it); null when the comment or its post is gone
const findComment = async (commentId, viewerId) => {
    const [comment] = await db
        .select({
            commentId: wlPostComments.commentId,
            postId: wlPostComments.postId,
            authorId: wlPostComments.customerId,
            parentCommentId: wlPostComments.parentCommentId,
            postOwnerId: wlPosts.customerId,
            canView: canViewPost(viewerId),
        })
        .from(wlPostComments)
        .innerJoin(wlPosts, eq(wlPosts.postId, wlPostComments.postId))
        .where(and(eq(wlPostComments.commentId, commentId), eq(wlPosts.status, '1')))
        .limit(1)
    return comment || null
}

const addComment = async (values) => {
    const [result] = await db.insert(wlPostComments).values({ ...values, createdAt: sql`NOW()` })
    return result.insertId
}

const updateComment = async (commentId, customerId, comment) => {
    const [result] = await db.update(wlPostComments)
        .set({ comment, updatedAt: sql`NOW()` })
        .where(and(eq(wlPostComments.commentId, commentId), eq(wlPostComments.customerId, customerId)))
    return result.affectedRows > 0
}

// Deletes the comment; its replies and likes go with it (foreign keys)
const deleteComment = async (commentId) => {
    const [result] = await db.delete(wlPostComments).where(eq(wlPostComments.commentId, commentId))
    return result.affectedRows > 0
}

const commentColumns = (viewerId) => ({
    commentId: wlPostComments.commentId,
    postId: wlPostComments.postId,
    parentCommentId: wlPostComments.parentCommentId,
    comment: wlPostComments.comment,
    createdAt: wlPostComments.createdAt,
    updatedAt: wlPostComments.updatedAt,
    // Worked out by the database, so "2h" does not depend on the server time zone
    ageSeconds: sql`TIMESTAMPDIFF(SECOND, ${wlPostComments.createdAt}, NOW())`.mapWith(Number),
    likesCount: sql`(SELECT COUNT(*) FROM wl_comment_likes AS comment_like WHERE comment_like.comment_id = wl_post_comments.comment_id)`
        .mapWith(Number),
    repliesCount: sql`(SELECT COUNT(*) FROM wl_post_comments AS reply WHERE reply.parent_comment_id = wl_post_comments.comment_id)`
        .mapWith(Number),
    isLiked: sql`EXISTS (SELECT 1 FROM wl_comment_likes AS my_like
        WHERE my_like.comment_id = wl_post_comments.comment_id AND my_like.customer_id = ${viewerId})`.mapWith(Boolean),
    authorId: wlCustomers.customerId,
    authorType: wlCustomers.customerType,
    authorFirstName: wlCustomers.firstName,
    authorLastName: wlCustomers.lastName,
    authorOrganizationName: wlCustomers.organizationName,
    authorProfileImage: wlCustomers.profileImage,
})

const commentQuery = (viewerId) => db
    .select(commentColumns(viewerId))
    .from(wlPostComments)
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlPostComments.customerId))

// One comment as the list shows it
const findCommentView = async (commentId, viewerId) => {
    const [comment] = await commentQuery(viewerId).where(eq(wlPostComments.commentId, commentId)).limit(1)
    return comment || null
}

// Top-level comments, or the replies of a comment: oldest first, as the Comments sheet shows them
// (cursor = the last comment_id seen)
const listComments = async (postId, parentCommentId, viewerId, { cursor, limit }) => commentQuery(viewerId)
    .where(and(
        eq(wlPostComments.postId, postId),
        parentCommentId ? eq(wlPostComments.parentCommentId, parentCommentId) : isNull(wlPostComments.parentCommentId),
        cursor ? gt(wlPostComments.commentId, cursor) : undefined,
    ))
    .orderBy(asc(wlPostComments.commentId))
    .limit(limit + 1)

// ---------- Comment likes ----------

const likeComment = (commentId, customerId) => insertOnce(wlCommentLikes, { commentId, customerId })

const unlikeComment = async (commentId, customerId) => {
    const [result] = await db.delete(wlCommentLikes)
        .where(and(eq(wlCommentLikes.commentId, commentId), eq(wlCommentLikes.customerId, customerId)))
    return result.affectedRows > 0
}

const findCommentCounts = async (commentId, viewerId) => {
    const [rows] = await db.execute(sql`SELECT
        (SELECT COUNT(*) FROM wl_comment_likes WHERE comment_id = ${commentId}) AS likes_count,
        EXISTS (SELECT 1 FROM wl_comment_likes WHERE comment_id = ${commentId} AND customer_id = ${viewerId}) AS is_liked`)
    return { likesCount: Number(rows[0].likes_count), isLiked: Number(rows[0].is_liked) === 1 }
}

module.exports = {
    findPost,
    findPostCounts,
    likePost,
    unlikePost,
    listPostLikes,
    findComment,
    addComment,
    updateComment,
    deleteComment,
    findCommentView,
    listComments,
    likeComment,
    unlikeComment,
    findCommentCounts,
    listCommentLikes,
}
