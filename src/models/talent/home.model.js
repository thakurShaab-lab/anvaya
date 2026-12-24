const { and, asc, desc, eq, inArray, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlHeaderImages } = require('../../schema/wl-header-images')
const { wlTalentCategories } = require('../../schema/wl-talent-categories')
const { wlProjects } = require('../../schema/wl-projects')
const { wlProjectApplications } = require('../../schema/wl-project-applications')

const SECTION_LIMIT = 10
const WINNERS_PER_RESULT = 3

const splitIds = (value) => (value ? String(value).split(',').map(Number).filter(Boolean) : [])

// The logged-in talent, with the categories and age used for recommendations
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
            email: wlCustomers.email,
            mobileNumber: wlCustomers.mobileNumber,
            isMobileVerified: wlCustomers.isMobileVerified,
            isFeePaid: wlCustomers.isFeePaid,
            profileImage: wlCustomers.profileImage,
            gender: wlCustomers.gender,
            city: wlCustomers.city,
            state: wlCustomers.state,
            age: sql`TIMESTAMPDIFF(YEAR, ${wlCustomers.dateOfBirth}, CURDATE())`.mapWith((value) => (value === null ? null : Number(value))),
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)
    if (!talent) return null

    const [portfolio] = await db
        .select({ skillCatId: wlPortfolio.skillCatId })
        .from(wlPortfolio)
        .where(eq(wlPortfolio.customerId, customerId))
        .orderBy(desc(wlPortfolio.portfolioId))
        .limit(1)

    return { ...talent, categoryIds: splitIds(portfolio?.skillCatId) }
}

// Active banners (status '1')
const listBanners = async () => db
    .select({
        id: wlHeaderImages.id,
        headerImage: wlHeaderImages.headerImage,
        headerUrl: wlHeaderImages.headerUrl,
        lineOne: wlHeaderImages.lineOne,
        lineTwo: wlHeaderImages.lineTwo,
        lineThree: wlHeaderImages.lineThree,
        lineFour: wlHeaderImages.lineFour,
        lineFive: wlHeaderImages.lineFive,
    })
    .from(wlHeaderImages)
    .where(eq(wlHeaderImages.status, '1'))
    .orderBy(asc(wlHeaderImages.id))

// ---------- Open projects (published, application deadline ahead, organization active) ----------
// Subqueries name their tables in full: Drizzle leaves columns unqualified inside sql`` subqueries.

// Submitted applications the organization can see (not drafts, not waiting for the fee payment)
const applicantsCount = sql`(SELECT COUNT(*) FROM wl_project_applications AS application
    WHERE application.project_id = wl_projects.project_id AND application.status <> 'draft' AND application.payment_status <> 'pending')`
const firstAuditionDate = sql`(SELECT MIN(audition_round.round_date) FROM wl_project_rounds AS audition_round
    WHERE audition_round.project_id = wl_projects.project_id)`

const openProject = and(
    eq(wlProjects.status, 'published'),
    sql`${wlProjects.applicationDeadline} > NOW()`,
    eq(wlCustomers.status, '1'),
)

const projectFields = (talentId) => ({
    projectId: wlProjects.projectId,
    projectName: wlProjects.projectName,
    coverImage: wlProjects.coverImage,
    categoryId: wlProjects.categoryId,
    categoryName: wlTalentCategories.categoryName,
    organizationId: wlCustomers.customerId,
    organizationName: wlCustomers.organizationName,
    organizationLogo: wlCustomers.profileImage,
    organizationVerificationStatus: wlCustomers.verificationStatus,
    locationType: wlProjects.locationType,
    city: wlProjects.city,
    state: wlProjects.state,
    auditionDate: sql`${firstAuditionDate}`.mapWith((value) => value ?? null),
    applicationDeadline: wlProjects.applicationDeadline,
    daysLeft: sql`DATEDIFF(${wlProjects.applicationDeadline}, CURDATE())`.mapWith(Number),
    isPaid: wlProjects.isPaid,
    applicationFee: wlProjects.applicationFee,
    applicantsCount: sql`${applicantsCount}`.mapWith(Number),
    // Submitted (a draft of Apply for Audition does not count)
    hasApplied: sql`EXISTS (SELECT 1 FROM wl_project_applications AS own_application
        WHERE own_application.project_id = wl_projects.project_id AND own_application.customer_id = ${talentId}
        AND own_application.status <> 'draft')`
        .mapWith((value) => Number(value) === 1),
})

const openProjects = (talentId, where, orderBy) => db
    .select(projectFields(talentId))
    .from(wlProjects)
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjects.customerId))
    .leftJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlProjects.categoryId))
    .where(and(openProject, where))
    .orderBy(...orderBy)
    .limit(SECTION_LIMIT)

// Recommended: the talent's categories, gender and age (when the profile has them), not applied yet; closing soonest first
const listRecommendedProjects = (talent) => openProjects(talent.customerId, and(
    talent.categoryIds.length ? inArray(wlProjects.categoryId, talent.categoryIds) : undefined,
    talent.gender ? sql`${wlProjects.gender} IN ('any', ${talent.gender})` : undefined,
    talent.age !== null
        ? sql`(${wlProjects.minAge} IS NULL OR ${talent.age} BETWEEN ${wlProjects.minAge} AND ${wlProjects.maxAge})`
        : undefined,
    sql`NOT EXISTS (SELECT 1 FROM wl_project_applications AS own_application
        WHERE own_application.project_id = wl_projects.project_id AND own_application.customer_id = ${talent.customerId}
        AND own_application.status <> 'draft')`,
), [asc(wlProjects.applicationDeadline)])

// Trending: most applications in the last 7 days, then most applications overall, then newest
const listTrendingProjects = (talent) => openProjects(talent.customerId, undefined, [
    desc(sql`(SELECT COUNT(*) FROM wl_project_applications AS recent_application
        WHERE recent_application.project_id = wl_projects.project_id AND recent_application.applied_at >= NOW() - INTERVAL 7 DAY
        AND recent_application.status <> 'draft' AND recent_application.payment_status <> 'pending')`),
    desc(applicantsCount),
    desc(wlProjects.publishedAt),
])

// Near you: in-person / hybrid projects in the talent's city first, then the rest of the talent's state.
// Empty when the profile has no city or state.
const listNearbyProjects = (talent) => {
    if (!talent.city && !talent.state) return []
    const sameCity = talent.city ? sql`${wlProjects.city} = ${talent.city}` : sql`FALSE`
    const sameState = talent.state ? sql`${wlProjects.state} = ${talent.state}` : sql`FALSE`
    return openProjects(talent.customerId, and(
        inArray(wlProjects.locationType, ['in_person', 'hybrid']),
        sql`(${sameCity} OR ${sameState})`,
    ), [desc(sameCity), sql`${firstAuditionDate} IS NULL`, asc(firstAuditionDate), asc(wlProjects.applicationDeadline)])
}

// Upcoming deadlines: open projects closing soonest
const listUpcomingDeadlines = (talent) => openProjects(talent.customerId, undefined, [asc(wlProjects.applicationDeadline)])

// Featured organizations: active and verified, with the most open projects
const listFeaturedOrganizations = async () => {
    const openCount = sql`(SELECT COUNT(*) FROM wl_projects AS open_project
        WHERE open_project.customer_id = wl_customers.customer_id AND open_project.status = 'published'
        AND open_project.application_deadline > NOW())`

    return db
        .select({
            customerId: wlCustomers.customerId,
            organizationName: wlCustomers.organizationName,
            profileImage: wlCustomers.profileImage,
            city: wlCustomers.city,
            state: wlCustomers.state,
            openProjectsCount: sql`${openCount}`.mapWith(Number),
        })
        .from(wlCustomers)
        .where(and(
            eq(wlCustomers.customerType, '2'),
            eq(wlCustomers.status, '1'),
            eq(wlCustomers.verificationStatus, 'verified'),
            sql`${openCount} > 0`,
        ))
        .orderBy(desc(openCount), asc(wlCustomers.organizationName))
        .limit(SECTION_LIMIT)
}

// Latest results: closed projects with selected (shortlisted) talents, most recently closed first,
// with up to 3 selected talents each (highest score first)
const listLatestResults = async () => {
    const projects = await db
        .select({
            projectId: wlProjects.projectId,
            projectName: wlProjects.projectName,
            coverImage: wlProjects.coverImage,
            categoryName: wlTalentCategories.categoryName,
            organizationId: wlCustomers.customerId,
            organizationName: wlCustomers.organizationName,
            organizationLogo: wlCustomers.profileImage,
            resultDate: sql`COALESCE(${wlProjects.updatedAt}, ${wlProjects.publishedAt})`.mapWith(String),
            winnersCount: sql`(SELECT COUNT(*) FROM wl_project_applications AS selected
                WHERE selected.project_id = wl_projects.project_id AND selected.status = 'shortlisted')`.mapWith(Number),
        })
        .from(wlProjects)
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjects.customerId))
        .leftJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlProjects.categoryId))
        .where(and(
            eq(wlProjects.status, 'closed'),
            sql`EXISTS (SELECT 1 FROM wl_project_applications AS selected
                WHERE selected.project_id = wl_projects.project_id AND selected.status = 'shortlisted')`,
        ))
        .orderBy(desc(sql`COALESCE(${wlProjects.updatedAt}, ${wlProjects.publishedAt})`))
        .limit(SECTION_LIMIT)
    if (!projects.length) return []

    const winners = await db
        .select({
            projectId: wlProjectApplications.projectId,
            customerId: wlCustomers.customerId,
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            profileImage: wlCustomers.profileImage,
            score: wlProjectApplications.score,
        })
        .from(wlProjectApplications)
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
        .where(and(
            inArray(wlProjectApplications.projectId, projects.map((project) => project.projectId)),
            eq(wlProjectApplications.status, 'shortlisted'),
        ))
        .orderBy(sql`${wlProjectApplications.score} IS NULL`, desc(wlProjectApplications.score), asc(wlProjectApplications.appliedAt))

    return projects.map((project) => ({
        ...project,
        winners: winners.filter((winner) => winner.projectId === project.projectId).slice(0, WINNERS_PER_RESULT),
    }))
}

module.exports = {
    // Shared with the Explore Opportunities list (opportunity.model.js)
    applicantsCount,
    firstAuditionDate,
    openProject,
    projectFields,
    findTalent,
    listBanners,
    listRecommendedProjects,
    listTrendingProjects,
    listNearbyProjects,
    listUpcomingDeadlines,
    listFeaturedOrganizations,
    listLatestResults,
}
