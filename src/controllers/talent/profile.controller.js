const path = require('path')
const { z } = require('zod')
const QRCode = require('qrcode')
const env = require('../../config/env')
const { resolveMediaUrl, resolveImageUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { IMAGE_DIRS } = require('./home.controller')
const { PORTFOLIO_MEDIA_DIR } = require('./portfolioMedia.controller')
const applicationModel = require('../../models/talent/application.model')
const portfolioModel = require('../../models/talent/portfolio.model')
const profileModel = require('../../models/talent/profile.model')
const registerModel = require('../../models/talent/register.model')
const planModel = require('../../models/plan.model')
const notificationModel = require('../../models/notification.model')
const logger = require('../../utils/logger')
const { checkCustomer } = require('./notification.controller')
const { disconnectCustomer } = require('../../config/socket')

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

// Full years from "YYYY-MM-DD" to today in India; 0 without a date of birth
const ageFrom = (dateOfBirth) => {
    if (!dateOfBirth) return 0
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
                // (skills also have category_id); experience_level { id, name } or {}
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
                    experience_level: saved.experienceLevel ?? {},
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

// ---------- My Profile menu and QR card ----------

const ownSchema = z.strictObject({ ...baseFields })

// Profile QR image: PNG, brand colour on white, made on each request
const QR_OPTIONS = { type: 'image/png', width: 512, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#3D0C2E', light: '#FFFFFF' } }

// Profile completion checklist (weights total 100); the first item not done is the hint shown on the card
const COMPLETION_ITEMS = [
    { key: 'profile_photo', label: 'Add a profile photo', weight: 10, done: (p) => Boolean(p.profile.profileImage) },
    { key: 'bio', label: 'Write a short bio', weight: 10, done: (p) => Boolean(String(p.profile.biography || '').trim()) },
    { key: 'basic_details', label: 'Add your date of birth and location', weight: 10, done: (p) => Boolean(p.profile.dateOfBirth && p.profile.address?.city && p.profile.address?.state) },
    { key: 'talent_category', label: 'Choose your talent category', weight: 10, done: (p) => p.profile.talentCategories.length > 0 },
    { key: 'skills_experience', label: 'Add your skills, experience and languages', weight: 15, done: (p) => p.profile.talentSkills.length > 0 && Boolean(p.profile.experienceLevel) && p.profile.languages.length > 0 },
    { key: 'portfolio', label: 'Add a photo or video to your portfolio', weight: 15, done: (p) => p.portfolioCount > 0 },
    { key: 'social_links', label: 'Add a social link', weight: 10, done: (p) => p.socialLinksCount > 0 },
    { key: 'achievement', label: 'Add an achievement', weight: 5, done: (p) => p.achievementsCount > 0 },
    { key: 'certificate', label: 'Add a certificate', weight: 15, done: (p) => p.certificatesCount > 0 },
]

// The logged-in talent's profile header data (shared by the menu and the QR card);
// city: the customer record's, else the profile address city saved by POST /profile
const loadOwnHeader = async (req, customerId, addressCity = null) => {
    const talent = await profileModel.findTalent(customerId)
    if (!talent) return null
    const [{ skills, specializations }, profileImage] = await Promise.all([
        profileModel.findSkills(customerId),
        resolveImageUrl(req, IMAGE_DIRS.customer, talent.profileImage),
    ])
    const name = [talent.firstName, talent.lastName].filter(Boolean).join(' ')
    const title = specializations[0]?.name || skills[0]?.name || null
    const city = talent.city || addressCity || null
    return {
        talent,
        header: {
            customer_id: customerId,
            name,
            profile_image: profileImage,
            is_verified: talent.verificationStatus === 'verified',
            // "Hindustani Vocalist · Jaipur"
            title,
            city,
            subtitle: [title, city].filter(Boolean).join(' · '),
        },
    }
}

// POST /profile/menu: My Profile screen (header, plan badge, profile completion, menu counts) for the logged-in talent
const getProfileMenu = async (req, res) => {
    try {
        const data = await checkRequest(req, res, ownSchema)
        if (!data) return null

        const [profile, media, achievements, portfolio, purchase, unread] = await Promise.all([
            registerModel.findProfile(data.customer_id),
            portfolioModel.findPortfolioMedia(data.customer_id),
            portfolioModel.findAchievements(data.customer_id),
            portfolioModel.findPortfolio(data.customer_id),
            planModel.findCurrentPurchase(data.customer_id),
            notificationModel.countUnread(data.customer_id),
        ])
        const own = await loadOwnHeader(req, data.customer_id, profile.address?.city)
        if (!own) return sendError(res, 404, 'Account not found', 'customer_id')
        const portfolioCount = media.filter((item) => item.image || item.video).length
        const certificatesCount = media.filter((item) => item.document).length
        const socialLinksCount = portfolio
            ? [portfolio.instagramLink, portfolio.youtubeLink, portfolio.facebookLink, portfolio.spotifyLink, portfolio.websiteLink].filter(Boolean).length
            : 0
        const facts = { profile, portfolioCount, certificatesCount, socialLinksCount, achievementsCount: achievements.length }

        const items = COMPLETION_ITEMS.map((item) => ({ key: item.key, label: item.label, weight: item.weight, is_done: item.done(facts) }))
        const percent = items.filter((item) => item.is_done).reduce((sum, item) => sum + item.weight, 0)
        const next = items.find((item) => !item.is_done)
        // A current (not expired) plan purchase = premium (the free plan is never purchased)
        const isPremium = Boolean(purchase)
        const planName = purchase?.planName || 'Free'
        const unreadNotifications = Object.values(unread).reduce((sum, count) => sum + count, 0)

        return res.status(200).json({
            success: true,
            message: 'Profile fetched successfully',
            data: {
                profile: { ...own.header, is_premium: isPremium, plan_name: planName },
                completion: {
                    percent,
                    title: `${percent}% Profile Complete`,
                    // "Add a certificate to reach 100%"; empty when complete
                    hint: next ? `${next.label} to reach ${Math.min(100, percent + next.weight)}%` : 'Your profile is complete',
                    next_step: next?.key ?? null,
                    items,
                },
                // Menu rows: count / value shown on the right ("17", "2", "Premium")
                menu: {
                    portfolio_count: portfolioCount,
                    achievements_count: achievements.length,
                    certifications_count: certificatesCount,
                    social_links_count: socialLinksCount,
                    subscription_label: planName,
                    unread_notifications_count: unreadNotifications,
                },
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Profile menu')
    }
}

// POST /profile/qr: the QR card; qr_code = PNG image (data URL) of share_url, made at run time
const getProfileQr = async (req, res) => {
    try {
        const data = await checkRequest(req, res, ownSchema)
        if (!data) return null

        const own = await loadOwnHeader(req, data.customer_id)
        if (!own) return sendError(res, 404, 'Account not found', 'customer_id')

        const url = shareUrl(data.customer_id)
        const qrCode = await QRCode.toDataURL(url, QR_OPTIONS)
        return res.status(200).json({
            success: true,
            message: 'Profile QR fetched successfully',
            data: {
                customer_id: data.customer_id,
                name: own.header.name,
                profile_image: own.header.profile_image,
                is_verified: own.header.is_verified,
                share_url: url,
                // Shown under the name, without https://
                display_url: url.replace(/^https?:\/\//, ''),
                // <img src="..."> / Image.memory(base64Decode(...)): scanning it opens share_url
                qr_code: qrCode,
                qr_value: url,
                share_text: `Check out ${own.header.name}'s profile on ANVAYA: ${url}`,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Profile QR')
    }
}

// Delete Account (talent and organization): status '2' in wl_customers. The data stays in the database,
// but the account can no longer log in or use any API (they all require status '1')
const deleteAccountSchema = z.strictObject({ ...baseFields })

const deleteAccount = async (req, res) => {
    try {
        const result = deleteAccountSchema.safeParse(req.body ?? {})
        if (!result.success) return sendBadRequest(res, result.error)
        if (!(await checkCustomer(req, res, result.data))) return undefined

        const customerId = result.data.customer_id
        if (!(await profileModel.deleteAccount(customerId))) {
            return sendError(res, 409, 'This account is already deleted or inactive', 'customer_id')
        }
        disconnectCustomer(customerId)
        logger.info('Customer deleted account', { customerId })

        return res.status(200).json({ success: true, message: 'Your account has been deleted successfully', data: {} })
    } catch (error) {
        return handleServerError(res, error, 'Delete account')
    }
}

module.exports = { getTalentProfile, setFollow, getProfileMenu, getProfileQr, deleteAccount }
