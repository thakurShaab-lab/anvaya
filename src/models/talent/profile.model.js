const { and, count, desc, eq, inArray, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlCustomerFollows } = require('../../schema/wl-customer-follows')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlPosts } = require('../../schema/wl-posts')
const { wlProjectApplications } = require('../../schema/wl-project-applications')
const { wlCustomersAchievement } = require('../../schema/wl-customers-achievement')
const { wlTalentSkills } = require('../../schema/wl-talent-skills')
const { wlSpecializations } = require('../../schema/wl-specializations')
const { splitIds } = require('./register.model')

// An active talent (customer type 1), or null
const findTalent = async (talentId) => {
    const [talent] = await db
        .select({
            customerId: wlCustomers.customerId,
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            profileImage: wlCustomers.profileImage,
            verificationStatus: wlCustomers.verificationStatus,
            city: wlCustomers.city,
            state: wlCustomers.state,
            country: wlCustomers.country,
            biography: wlCustomers.biography,
        })
        .from(wlCustomers)
        .where(and(
            eq(wlCustomers.customerId, talentId),
            eq(wlCustomers.customerType, '1'),
            eq(wlCustomers.status, '1'),
        ))
        .limit(1)
    return talent || null
}

// Names of the talent's skills and specializations, in the order saved on the portfolio
const findSkills = async (talentId) => {
    const [portfolio] = await db
        .select({ skillId: wlPortfolio.skillId, specialization: wlPortfolio.specialization })
        .from(wlPortfolio)
        .where(eq(wlPortfolio.customerId, talentId))
        .orderBy(desc(wlPortfolio.portfolioId))
        .limit(1)

    const skillIds = splitIds(portfolio?.skillId)
    const specializationIds = splitIds(portfolio?.specialization)
    const [skills, specializations] = await Promise.all([
        skillIds.length
            ? db.select({ id: wlTalentSkills.skillId, name: wlTalentSkills.skillName })
                .from(wlTalentSkills)
                .where(and(inArray(wlTalentSkills.skillId, skillIds), eq(wlTalentSkills.status, '1')))
            : [],
        specializationIds.length
            ? db.select({ id: wlSpecializations.specializationId, name: wlSpecializations.specializationName })
                .from(wlSpecializations)
                .where(inArray(wlSpecializations.specializationId, specializationIds))
            : [],
    ])

    const inSavedOrder = (ids, rows) => ids.map((id) => rows.find((row) => row.id === id)).filter(Boolean)
    return { skills: inSavedOrder(skillIds, skills), specializations: inSavedOrder(specializationIds, specializations) }
}

const countRows = async (table, where) => {
    const [row] = await db.select({ total: count() }).from(table).where(where)
    return Number(row?.total || 0)
}

const followersCount = (talentId) => countRows(wlCustomerFollows, eq(wlCustomerFollows.followingId, talentId))
const followingCount = (talentId) => countRows(wlCustomerFollows, eq(wlCustomerFollows.followerId, talentId))

const isFollowing = async (followerId, talentId) => {
    const [row] = await db
        .select({ followId: wlCustomerFollows.followId })
        .from(wlCustomerFollows)
        .where(and(eq(wlCustomerFollows.followerId, followerId), eq(wlCustomerFollows.followingId, talentId)))
        .limit(1)
    return Boolean(row)
}

// Posts the visitor can see: all of their own, public + followers-only when following, otherwise public only
const visiblePostsCount = (talentId, { isOwnProfile, following }) => {
    let visibility = ['public']
    if (isOwnProfile) visibility = ['public', 'followers_only', 'only_me']
    else if (following) visibility = ['public', 'followers_only']
    return countRows(wlPosts, and(
        eq(wlPosts.customerId, talentId),
        eq(wlPosts.status, '1'),
        inArray(wlPosts.visibility, visibility),
    ))
}

// Projects the talent has applied to (submitted, not a draft)
const projectsCount = (talentId) => countRows(wlProjectApplications, and(
    eq(wlProjectApplications.customerId, talentId),
    sql`${wlProjectApplications.status} <> 'draft'`,
))

const awardsCount = (talentId) => countRows(wlCustomersAchievement, eq(wlCustomersAchievement.customerId, talentId))

// Follow: false when already following (unique follower + following)
const follow = async (followerId, talentId) => {
    try {
        await db.insert(wlCustomerFollows).values({ followerId, followingId: talentId })
        return true
    } catch (error) {
        if ((error.cause || error).code === 'ER_DUP_ENTRY') return false
        throw error
    }
}

// Unfollow: false when not following
const unfollow = async (followerId, talentId) => {
    const [result] = await db
        .delete(wlCustomerFollows)
        .where(and(eq(wlCustomerFollows.followerId, followerId), eq(wlCustomerFollows.followingId, talentId)))
    return result.affectedRows > 0
}

// Delete account: status '2' (the row is kept); pending OTPs are cleared. Returns false if the account was not active
const deleteAccount = async (customerId) => {
    const [result] = await db.update(wlCustomers)
        .set({
            status: '2',
            mobileOtp: null,
            mobileOtpExpiresAt: null,
            passwordResetOtp: null,
            passwordResetOtpExpiresAt: null,
            updatedAt: sql`NOW()`,
        })
        .where(and(eq(wlCustomers.customerId, customerId), eq(wlCustomers.status, '1')))
    return result.affectedRows === 1
}

module.exports = {
    findTalent,
    findSkills,
    followersCount,
    followingCount,
    isFollowing,
    visiblePostsCount,
    projectsCount,
    awardsCount,
    follow,
    unfollow,
    deleteAccount,
}
