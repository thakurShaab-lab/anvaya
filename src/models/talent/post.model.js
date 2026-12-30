const { and, asc, desc, eq, inArray, lt, ne, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlTalentCategories } = require('../../schema/wl-talent-categories')
const { wlPosts } = require('../../schema/wl-posts')
const { wlPostMedia } = require('../../schema/wl-post-media')
const { wlPostCategories } = require('../../schema/wl-post-categories')

const findTalent = async (customerId) => {
    const [talent] = await db
        .select({
            customerId: wlCustomers.customerId,
            customerType: wlCustomers.customerType,
            status: wlCustomers.status,
            appId: wlCustomers.appId,
            deviceId: wlCustomers.deviceId,
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            profileImage: wlCustomers.profileImage,
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)

    return talent || null
}

// Active categories among categoryIds
const findActiveCategoryIds = async (categoryIds) => {
    const rows = await db
        .select({ categoryId: wlTalentCategories.categoryId })
        .from(wlTalentCategories)
        .where(and(inArray(wlTalentCategories.categoryId, categoryIds), eq(wlTalentCategories.status, '1')))

    return rows.map((row) => row.categoryId)
}

// Post, media (in upload order) and categories in one transaction; returns the post id
const createPost = async (customerId, post, media, categoryIds) => db.transaction(async (tx) => {
    const [result] = await tx.insert(wlPosts).values({ ...post, customerId, status: '1', createdAt: sql`NOW()` })
    const postId = result.insertId

    if (media.length) {
        await tx.insert(wlPostMedia).values(media.map((item, index) => ({
            postId,
            mediaType: item.mediaType,
            fileName: item.fileName,
            sortOrder: index + 1,
            createdAt: sql`NOW()`,
        })))
    }
    if (categoryIds.length) {
        await tx.insert(wlPostCategories).values(categoryIds.map((categoryId) => ({ postId, categoryId })))
    }
    return postId
})

const findPost = async (postId) => {
    const [post] = await db
        .select({
            postId: wlPosts.postId,
            customerId: wlPosts.customerId,
            description: wlPosts.description,
            location: wlPosts.location,
            visibility: wlPosts.visibility,
            createdAt: wlPosts.createdAt,
        })
        .from(wlPosts)
        .where(eq(wlPosts.postId, postId))
        .limit(1)
    if (!post) return null

    const [media, categories] = await Promise.all([
        db.select({ id: wlPostMedia.postMediaId, mediaType: wlPostMedia.mediaType, fileName: wlPostMedia.fileName })
            .from(wlPostMedia)
            .where(eq(wlPostMedia.postId, postId))
            .orderBy(asc(wlPostMedia.sortOrder)),
        db.select({ categoryId: wlTalentCategories.categoryId, categoryName: wlTalentCategories.categoryName })
            .from(wlPostCategories)
            .innerJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlPostCategories.categoryId))
            .where(eq(wlPostCategories.postId, postId))
            .orderBy(asc(wlTalentCategories.sortOrder)),
    ])

    return { ...post, media, categories }
}

// Home feed: other talents' active posts the viewer may see, newest first (cursor = the last post_id seen).
// Instagram-like visibility: public = everyone; followers_only = only the author's followers; only_me = nobody else.
const listFeed = async (viewerId, { cursor, limit }) => {
    const viewerFollowsAuthor = sql`EXISTS (SELECT 1 FROM wl_customer_follows AS viewer_follow
        WHERE viewer_follow.follower_id = ${viewerId} AND viewer_follow.following_id = wl_posts.customer_id)`
    const posts = await db
        .select({
            postId: wlPosts.postId,
            description: wlPosts.description,
            location: wlPosts.location,
            visibility: wlPosts.visibility,
            createdAt: wlPosts.createdAt,
            // Worked out by the database, so "5h" does not depend on the server time zone
            ageSeconds: sql`TIMESTAMPDIFF(SECOND, ${wlPosts.createdAt}, NOW())`.mapWith(Number),
            authorId: wlCustomers.customerId,
            authorFirstName: wlCustomers.firstName,
            authorLastName: wlCustomers.lastName,
            authorProfileImage: wlCustomers.profileImage,
            isFollowing: viewerFollowsAuthor.mapWith(Boolean),
            likesCount: sql`(SELECT COUNT(*) FROM wl_post_likes AS post_like WHERE post_like.post_id = wl_posts.post_id)`.mapWith(Number),
            commentsCount: sql`(SELECT COUNT(*) FROM wl_post_comments AS post_comment WHERE post_comment.post_id = wl_posts.post_id)`
                .mapWith(Number),
            isLiked: sql`EXISTS (SELECT 1 FROM wl_post_likes AS my_like
                WHERE my_like.post_id = wl_posts.post_id AND my_like.customer_id = ${viewerId})`.mapWith(Boolean),
        })
        .from(wlPosts)
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlPosts.customerId))
        .where(and(
            eq(wlPosts.status, '1'),
            eq(wlCustomers.customerType, '1'),
            eq(wlCustomers.status, '1'),
            ne(wlPosts.customerId, viewerId),
            sql`(${wlPosts.visibility} = 'public' OR (${wlPosts.visibility} = 'followers_only' AND ${viewerFollowsAuthor}))`,
            cursor ? lt(wlPosts.postId, cursor) : undefined,
        ))
        .orderBy(desc(wlPosts.postId))
        // One extra row tells whether there is a next page
        .limit(limit + 1)

    const media = posts.length
        ? await db
            .select({ postId: wlPostMedia.postId, id: wlPostMedia.postMediaId, mediaType: wlPostMedia.mediaType, fileName: wlPostMedia.fileName })
            .from(wlPostMedia)
            .where(inArray(wlPostMedia.postId, posts.map((post) => post.postId)))
            .orderBy(asc(wlPostMedia.postId), asc(wlPostMedia.sortOrder), asc(wlPostMedia.postMediaId))
        : []
    return posts.map((post) => ({ ...post, media: media.filter((item) => item.postId === post.postId) }))
}

module.exports = { findTalent, findActiveCategoryIds, createPost, findPost, listFeed }
