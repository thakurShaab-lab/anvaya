const { and, asc, eq, inArray, sql } = require('drizzle-orm')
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

module.exports = { findTalent, findActiveCategoryIds, createPost, findPost }
