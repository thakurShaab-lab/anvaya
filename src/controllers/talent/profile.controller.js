const path = require('path')
const { z } = require('zod')
const env = require('../../config/env')
const { resolveMediaUrl, resolveImageUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { IMAGE_DIRS } = require('./home.controller')
const { PORTFOLIO_MEDIA_DIR } = require('./portfolioMedia.controller')
const applicationModel = require('../../models/talent/application.model')
const portfolioModel = require('../../models/talent/portfolio.model')
const profileModel = require('../../models/talent/profile.model')
const registerModel = require('../../models/talent/register.model')

const { id, baseFields } = fields

// customer_id = the logged-in talent (visitor); talent_id = the profile being viewed / followed
const talentSchema = z.strictObject({
    ...baseFields,
    talent_id: id('Talent ID'),
})

// Profile screen: talent_id optional; without it the logged-in talent's own profile is returned
const profileSchema = z.strictObject({
    ...baseFields,
    talent_id: z.preprocess((value) => (value === '' || value === null ? undefined : value), id('Talent ID').optional()),
})

// Follow and unfollow are one API: is_following = 1 follows, 0 unfollows
const followSchema = talentSchema.extend({
    is_following: z.preprocess(
        (value) => (value === undefined || value === '' ? undefined : String(value).trim().toLowerCase()),
        z.enum(['1', '0', 'true', 'false'], { error: (issue) => (issue.input === undefined ? 'Is following is required' : 'Is following must be 1 or 0') })
            .transform((value) => value === '1' || value === 'true')
    ),
})

// Not available yet: no subscription table
const IS_PREMIUM = false

// Full years from "YYYY-MM-DD" to today in India; null without a date of birth
const ageFrom = (dateOfBirth) => {
    if (!dateOfBirth) return null
    const [year, month, day] = String(dateOfBirth).slice(0, 10).split('-').map(Number)
    const [nowYear, nowMonth, nowDay] = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10).split('-').map(Number)
    return nowYear - year - (nowMonth < month || (nowMonth === month && nowDay < day) ? 1 : 0)
}

const shareUrl = (talentId) => `${env.shareBaseUrl}/talent/${talentId}`
const followStatus = (following) => (following ? 'following' : 'not_following')
const fileType = (filename) => (path.extname(filename).toLowerCase() === '.pdf' ? 'pdf' : 'image')
// Videos and documents: null when the file is missing (no "no image" picture)
const fileUrl = (req, filename) => resolveMediaUrl(req, PORTFOLIO_MEDIA_DIR, filename, null, env.staticFileBaseUrl)

// Checks the request and the logged-in talent (token, type, status, app / device).
// Returns the parsed data, or null when the error is already sent.
const checkRequest = async (req, res, schema) => {
    const result = schema.safeParse(req.body ?? {})
    if (!result.success) {
        sendBadRequest(res, result.error)
        return null
    }
    const data = result.data

    if (req.tokenCustomerId !== data.customer_id) {
        sendError(res, 403, 'You are not logged in to this account', 'customer_id')
        return null
    }
    const visitor = await applicationModel.findTalent(data.customer_id)
    let problem = null
    if (!visitor) problem = [404, 'Account not found', 'customer_id']
    else if (visitor.customerType !== '1') problem = [403, 'This screen is only for talent / artist accounts', 'customer_id']
    else if (visitor.status !== '1') problem = [403, 'Your account is inactive. Please contact support.', 'customer_id']
    else if (visitor.appId !== data.app_id || visitor.deviceId !== data.device_id) {
        problem = [403, 'This app / device is not registered for this account', 'device_id']
    }
    if (problem) {
        sendError(res, ...problem)
        return null
    }
    return data
}

// POST /talent/profile: a talent's profile as seen by the logged-in talent; no talent_id = their own profile
const getTalentProfile = async (req, res) => {
    try {
        const data = await checkRequest(req, res, profileSchema)
        if (!data) return null

        const talent = await profileModel.findTalent(data.talent_id ?? data.customer_id)
        if (!talent) return sendError(res, 404, 'Talent not found', 'talent_id')

        const isOwnProfile = data.customer_id === talent.customerId
        const following = isOwnProfile ? false : await profileModel.isFollowing(data.customer_id, talent.customerId)

        const [{ skills, specializations }, media, achievements, followers, followingTotal, posts, projects, awards, saved] = await Promise.all([
            profileModel.findSkills(talent.customerId),
            portfolioModel.findPortfolioMedia(talent.customerId),
            portfolioModel.findAchievements(talent.customerId),
            profileModel.followersCount(talent.customerId),
            profileModel.followingCount(talent.customerId),
            profileModel.visiblePostsCount(talent.customerId, { isOwnProfile, following }),
            profileModel.projectsCount(talent.customerId),
            profileModel.awardsCount(talent.customerId),
            // Saved selections, as in the POST /profile response (Edit Profile)
            registerModel.findProfile(talent.customerId),
        ])

        // Portfolio grid: photos and videos, newest first; certificates are listed separately
        const portfolioMedia = media.filter((item) => item.image || item.video).reverse()
        const certificates = media.filter((item) => item.document)
        // No banner image is stored for talents: the newest portfolio photo is shown
        const bannerPhoto = portfolioMedia.find((item) => item.image)?.image || null

        const [profileImage, bannerImage, portfolioItems, certificateItems] = await Promise.all([
            resolveImageUrl(req, IMAGE_DIRS.customer, talent.profileImage),
            resolveImageUrl(req, PORTFOLIO_MEDIA_DIR, bannerPhoto),
            Promise.all(portfolioMedia.map(async (item) => ({
                id: item.id,
                type: item.image ? 'photo' : 'video',
                url: item.image ? await resolveImageUrl(req, PORTFOLIO_MEDIA_DIR, item.image) : await fileUrl(req, item.video),
            }))),
            Promise.all(certificates.map(async (item) => ({
                id: item.id,
                file_type: fileType(item.document),
                url: await fileUrl(req, item.document),
            }))),
        ])

        const location = [talent.city, talent.country].filter(Boolean).join(', ')

        return res.status(200).json({
            success: true,
            message: 'Talent profile fetched successfully',
            data: {
                profile: {
                    customer_id: talent.customerId,
                    name: [talent.firstName, talent.lastName].filter(Boolean).join(' '),
                    profile_image: profileImage,
                    banner_image: bannerImage,
                    is_verified: talent.verificationStatus === 'verified',
                    is_premium: IS_PREMIUM,
                    // "Bharatanatyam Dancer · Chennai, India"
                    specialization: specializations[0]?.name || skills[0]?.name || null,
                    location: location || null,
                    city: talent.city,
                    state: talent.state,
                    country: talent.country,
                    share_url: shareUrl(talent.customerId),
                },
                stats: {
                    followers: followers,
                    following: followingTotal,
                    posts,
                    projects,
                    awards,
                },
                is_own_profile: isOwnProfile,
                is_following: following,
                follow_status: followStatus(following),
                about: talent.biography || null,
                skills: skills.map((skill) => ({ skill_id: skill.id, skill_name: skill.name })),
                specializations: specializations.map((item) => ({ specialization_id: item.id, specialization_name: item.name })),
                portfolio: { count: portfolioItems.length, items: portfolioItems },
                achievements: {
                    count: achievements.length,
                    items: achievements.map((item) => ({
                        id: item.id,
                        title: item.title,
                        awarded_by: item.awardedBy,
                        year: item.year,
                    })),
                },
                certificates: { count: certificateItems.length, items: certificateItems },
                // The talent's saved profile values: date of birth / age, location, and selections [{ id, name }]
                // (skills also have category_id); experience_level { id, name } or null
                selected: {
                    date_of_birth: saved.dateOfBirth || null,
                    age: ageFrom(saved.dateOfBirth),
                    // The profile address saved by POST /profile; text = "Jaipur, Rajasthan"
                    location: {
                        address: saved.address?.address || null,
                        city: saved.address?.city || null,
                        state: saved.address?.state || null,
                        zipcode: saved.address?.zipcode || null,
                        country: saved.address?.country || null,
                        text: [saved.address?.city, saved.address?.state].filter(Boolean).join(', ') || null,
                    },
                    talent_category: saved.talentCategories,
                    talent_skills: saved.talentSkills,
                    languages: saved.languages,
                    experience_level: saved.experienceLevel,
                    specializations: saved.specializations,
                },
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Talent profile')
    }
}

// POST /talent/follow: follow (is_following = 1) or unfollow (is_following = 0) a talent; returns the new status and counts
const setFollow = async (req, res) => {
    try {
        const data = await checkRequest(req, res, followSchema)
        if (!data) return null

        const following = data.is_following
        const action = following ? 'follow' : 'unfollow'
        if (data.talent_id === data.customer_id) {
            return sendError(res, 400, `You cannot ${action} your own profile`, 'talent_id')
        }
        const talent = await profileModel.findTalent(data.talent_id)
        if (!talent) return sendError(res, 404, 'Talent not found', 'talent_id')

        if (following) {
            if (!(await profileModel.follow(data.customer_id, talent.customerId))) {
                return sendError(res, 409, 'You are already following this talent', 'talent_id')
            }
        } else if (!(await profileModel.unfollow(data.customer_id, talent.customerId))) {
            return sendError(res, 409, 'You are not following this talent', 'talent_id')
        }

        const [followers, yourFollowing] = await Promise.all([
            profileModel.followersCount(talent.customerId),
            profileModel.followingCount(data.customer_id),
        ])

        return res.status(200).json({
            success: true,
            message: following ? 'You are now following this talent' : 'You have unfollowed this talent',
            data: {
                talent_id: talent.customerId,
                is_following: following,
                follow_status: followStatus(following),
                // The talent's followers and the logged-in talent's following, after the change
                followers_count: followers,
                your_following_count: yourFollowing,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Talent follow')
    }
}

module.exports = { getTalentProfile, setFollow }
