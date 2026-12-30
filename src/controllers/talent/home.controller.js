const { z } = require('zod')
const logger = require('../../utils/logger')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { appId, deviceId } = require('./register.validation')
const { listTalentCategories } = require('../../models/talent/category.model')
const homeModel = require('../../models/talent/home.model')
const { countUnread } = require('../../models/notification.model')
const messageModel = require('../../models/message.model')

// Server folders of the images
const IMAGE_DIRS = {
    banner: 'header_images',
    category: 'categories',
    project: 'projects',
    customer: 'customers', // talent profile images and organization logos
}

const homeSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    customer_id: z.preprocess(
        (value) => (typeof value === 'number' ? String(value) : value),
        z.string({ error: 'Customer ID is required' }).trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number)
    ),
})

const sendError = (res, status, message, field = null) => res.status(status).json({ success: false, message, field })

const sendBadRequest = (res, error) => {
    const issue = error.issues[0]
    const field = issue.path.length ? issue.path.join('.') : null
    return res.status(400).json({
        success: false,
        message: field ? withFieldName(fieldLabel(issue.path), issue.message) : issue.message,
        field,
    })
}

const handleServerError = (res, error) => {
    const dbError = error.cause || error
    logger.error('Home page failed', { code: dbError.code, message: dbError.message })

    const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
    if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
    return sendError(res, 500, 'Something went wrong. Please try again later.')
}

// Checks every image of the page once (in parallel; the same logo often appears on several cards) and returns
// a lookup: image(dir, filename) -> URL, or the "no image" picture when the file is missing
const resolveImages = async (req, images) => {
    const key = (dir, filename) => `${dir}/${filename || ''}`
    const unique = new Map(images.map(([dir, filename]) => [key(dir, filename), [dir, filename]]))
    const urls = new Map(await Promise.all([...unique].map(async ([imageKey, [dir, filename]]) => (
        [imageKey, await resolveImageUrl(req, dir, filename)]
    ))))
    return (dir, filename) => urls.get(key(dir, filename))
}

const fullName = (person) => `${person.firstName || ''} ${person.lastName || ''}`.trim()

// "Kalakshetra Arts" -> "KA" (shown when there is no logo)
const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join('')

const organizationData = (project, image) => ({
    customer_id: project.organizationId,
    name: project.organizationName,
    initials: initials(project.organizationName),
    logo: image(IMAGE_DIRS.customer, project.organizationLogo),
    is_verified: project.organizationVerificationStatus === 'verified',
})

// One project card (Recommended, Trending, Near you, Upcoming deadlines)
const projectData = (image) => (project) => ({
    project_id: project.projectId,
    project_name: project.projectName,
    cover_image: image(IMAGE_DIRS.project, project.coverImage),
    category_id: project.categoryId,
    category_name: project.categoryName,
    organization: organizationData(project, image),
    location_type: project.locationType,
    city: project.city,
    state: project.state,
    audition_date: project.auditionDate,
    application_deadline: project.applicationDeadline,
    days_left: project.daysLeft,
    is_paid: project.isPaid === '1',
    application_fee: Number(project.applicationFee),
    applicants_count: project.applicantsCount,
    has_applied: project.hasApplied,
})

// POST /home: the talent home page, every section in one response (in screen order)
const getHomePage = async (req, res) => {
    const result = homeSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (req.tokenCustomerId !== data.customer_id) return sendError(res, 403, 'You are not logged in to this account', 'customer_id')

        const talent = await homeModel.findTalent(data.customer_id)
        if (!talent) return sendError(res, 404, 'Account not found', 'customer_id')
        if (talent.customerType !== '1') return sendError(res, 403, 'The home page is only for talent / artist accounts', 'customer_id')
        if (talent.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.', 'customer_id')
        if (talent.appId !== data.app_id || talent.deviceId !== data.device_id) {
            return sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        }

        const [banners, categories, recommended, trending, nearby, deadlines, organizations, results, unread, unreadMessages] = await Promise.all([
            homeModel.listBanners(),
            listTalentCategories(),
            homeModel.listRecommendedProjects(talent),
            homeModel.listTrendingProjects(talent),
            homeModel.listNearbyProjects(talent),
            homeModel.listUpcomingDeadlines(talent),
            homeModel.listFeaturedOrganizations(),
            homeModel.listLatestResults(),
            countUnread(talent.customerId),
            messageModel.countUnread(talent.customerId),
        ])

        const projectLists = [recommended, trending, nearby, deadlines]
        const image = await resolveImages(req, [
            [IMAGE_DIRS.customer, talent.profileImage],
            ...banners.map((banner) => [IMAGE_DIRS.banner, banner.headerImage]),
            ...categories.map((category) => [IMAGE_DIRS.category, category.categoryIcon]),
            ...projectLists.flat().flatMap((project) => [[IMAGE_DIRS.project, project.coverImage], [IMAGE_DIRS.customer, project.organizationLogo]]),
            ...organizations.map((organization) => [IMAGE_DIRS.customer, organization.profileImage]),
            ...results.flatMap((project) => [
                [IMAGE_DIRS.project, project.coverImage],
                [IMAGE_DIRS.customer, project.organizationLogo],
                ...project.winners.map((winner) => [IMAGE_DIRS.customer, winner.profileImage]),
            ]),
        ])

        return res.status(200).json({
            success: true,
            message: 'Home page data fetched successfully',
            data: {
                // 1. Talent details
                talent_details: {
                    talent: {
                        customer_id: talent.customerId,
                        first_name: talent.firstName,
                        last_name: talent.lastName,
                        full_name: fullName(talent),
                        email: talent.email,
                        mobile_number: talent.mobileNumber,
                        is_mobile_verified: Boolean(talent.isMobileVerified),
                        is_fee_paid: talent.isFeePaid === '1',
                        profile_image: image(IMAGE_DIRS.customer, talent.profileImage),
                        gender: talent.gender,
                        age: talent.age,
                        city: talent.city,
                        state: talent.state,
                    },
                    message_count: unreadMessages,
                    notification_count: Object.values(unread).reduce((sum, count) => sum + count, 0),
                },
                // 2. Banners
                banners: banners.map((banner) => ({
                    id: banner.id,
                    image: image(IMAGE_DIRS.banner, banner.headerImage),
                    url: banner.headerUrl,
                    line_one: banner.lineOne,
                    line_two: banner.lineTwo,
                    line_three: banner.lineThree,
                    line_four: banner.lineFour,
                    line_five: banner.lineFive,
                })),
                // 3. Talent categories
                talent_categories: categories.map((category) => ({
                    category_id: category.categoryId,
                    category_name: category.categoryName,
                    category_icon: image(IMAGE_DIRS.category, category.categoryIcon),
                })),
                // 4. Recommended for you
                recommended_projects: recommended.map(projectData(image)),
                // 5. Trending
                trending_projects: trending.map(projectData(image)),
                // 6. Auditions near you (same city first, then same state; distance needs map coordinates, not stored yet)
                auditions_near_you: nearby.map((project) => ({ ...projectData(image)(project), distance_km: null })),
                // 7. Upcoming deadlines
                upcoming_audition_deadlines: deadlines.map(projectData(image)),
                // 8. Featured organizations
                featured_organizations: organizations.map((organization) => ({
                    customer_id: organization.customerId,
                    name: organization.organizationName,
                    initials: initials(organization.organizationName),
                    logo: image(IMAGE_DIRS.customer, organization.profileImage),
                    city: organization.city,
                    state: organization.state,
                    open_projects_count: organization.openProjectsCount,
                })),
                // 9. Latest results (closed projects with selected talents)
                latest_results: results.map((project) => ({
                    project_id: project.projectId,
                    project_name: project.projectName,
                    cover_image: image(IMAGE_DIRS.project, project.coverImage),
                    category_name: project.categoryName,
                    organization: {
                        customer_id: project.organizationId,
                        name: project.organizationName,
                        initials: initials(project.organizationName),
                        logo: image(IMAGE_DIRS.customer, project.organizationLogo),
                    },
                    result_date: project.resultDate,
                    winners_count: project.winnersCount,
                    winners: project.winners.map((winner) => ({
                        customer_id: winner.customerId,
                        name: fullName(winner),
                        profile_image: image(IMAGE_DIRS.customer, winner.profileImage),
                        score: winner.score === null ? null : Number(winner.score),
                    })),
                })),
            },
        })
    } catch (error) {
        return handleServerError(res, error)
    }
}

module.exports = { getHomePage, IMAGE_DIRS, resolveImages, projectData }
