const { and, asc, desc, eq, ne, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlTalentCategories } = require('../../schema/wl-talent-categories')
const { wlProjects } = require('../../schema/wl-projects')
const { wlSearchHistory } = require('../../schema/wl-search-history')
const { openProject, projectFields } = require('./home.model')

const RECENT_LIMIT = 10
const TRENDING_LIMIT = 4

// % and _ typed by the user are matched literally
const like = (value) => `%${value.replace(/[\\%_]/g, '\\$&')}%`

// Subqueries name their tables in full: Drizzle leaves columns unqualified inside sql`` subqueries.

// ---------- Recent searches ----------

const listRecentSearches = async (customerId) => db
    .select({ searchId: wlSearchHistory.searchId, keyword: wlSearchHistory.keyword, searchedAt: wlSearchHistory.searchedAt })
    .from(wlSearchHistory)
    .where(eq(wlSearchHistory.customerId, customerId))
    .orderBy(desc(wlSearchHistory.searchedAt), desc(wlSearchHistory.searchId))
    .limit(RECENT_LIMIT)

// A keyword searched again moves to the top
const saveSearch = async (customerId, keyword) => db
    .insert(wlSearchHistory)
    .values({ customerId, keyword, searchedAt: sql`NOW()` })
    .onDuplicateKeyUpdate({ set: { searchedAt: sql`NOW()` } })

// One (searchId) or all of the customer's recent searches; returns how many were removed
const deleteSearches = async (customerId, searchId) => {
    const [result] = await db
        .delete(wlSearchHistory)
        .where(and(eq(wlSearchHistory.customerId, customerId), searchId ? eq(wlSearchHistory.searchId, searchId) : undefined))
    return result.affectedRows
}

// ---------- Trending categories ----------

// Active categories with the most open projects
const listTrendingCategories = async () => {
    const openCount = sql`(SELECT COUNT(*) FROM wl_projects AS open_project
        INNER JOIN wl_customers AS open_organization ON open_organization.customer_id = open_project.customer_id
        WHERE open_project.category_id = wl_talent_categories.category_id AND open_project.status = 'published'
        AND open_project.application_deadline > NOW() AND open_organization.status = '1')`

    return db
        .select({
            categoryId: wlTalentCategories.categoryId,
            categoryName: wlTalentCategories.categoryName,
            categoryIcon: wlTalentCategories.categoryIcon,
            openCount: sql`${openCount}`.mapWith(Number),
        })
        .from(wlTalentCategories)
        .where(and(eq(wlTalentCategories.status, '1'), sql`${openCount} > 0`))
        .orderBy(desc(openCount), asc(wlTalentCategories.sortOrder), asc(wlTalentCategories.categoryName))
        .limit(TRENDING_LIMIT)
}

// ---------- Search tabs ----------

// Project name, organization, category or city (the same as the Explore Opportunities search)
const projectMatch = (keyword) => sql`(${wlProjects.projectName} LIKE ${like(keyword)} OR ${wlCustomers.organizationName} LIKE ${like(keyword)}
    OR ${wlTalentCategories.categoryName} LIKE ${like(keyword)} OR ${wlProjects.city} LIKE ${like(keyword)})`

// Past projects: closed, or published and ended (the organization profile's Past Projects rule)
const completedProject = and(
    sql`(${wlProjects.status} = 'closed' OR (${wlProjects.status} = 'published' AND ${wlProjects.endDate} < CURDATE()))`,
    eq(wlCustomers.status, '1'),
)

const projectQuery = (fields) => db
    .select(fields)
    .from(wlProjects)
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjects.customerId))
    .leftJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlProjects.categoryId))

// The talent's latest portfolio row (skills, categories and specializations are saved there)
const latestPortfolio = sql`${wlPortfolio.portfolioId} = (
    SELECT MAX(latest_portfolio.portfolio_id) FROM wl_portfolio AS latest_portfolio
    WHERE latest_portfolio.customer_id = wl_customers.customer_id
)`

// Name, city, or a skill / category / specialization of the latest portfolio
const artistMatch = (keyword) => sql`(TRIM(CONCAT(${wlCustomers.firstName}, ' ', ${wlCustomers.lastName})) LIKE ${like(keyword)}
    OR ${wlCustomers.city} LIKE ${like(keyword)}
    OR EXISTS (SELECT 1 FROM wl_talent_skills AS match_skill
        WHERE FIND_IN_SET(match_skill.skill_id, wl_portfolio.skill_id) AND match_skill.skill_name LIKE ${like(keyword)})
    OR EXISTS (SELECT 1 FROM wl_talent_categories AS match_category
        WHERE FIND_IN_SET(match_category.category_id, wl_portfolio.skill_cat_id) AND match_category.category_name LIKE ${like(keyword)})
    OR EXISTS (SELECT 1 FROM wl_specializations AS match_specialization
        WHERE FIND_IN_SET(match_specialization.specialization_id, wl_portfolio.specialization)
        AND match_specialization.specialization_name LIKE ${like(keyword)}))`

// Active talents other than the viewer
const artistWhere = (viewerId, keyword) => and(
    eq(wlCustomers.customerType, '1'),
    eq(wlCustomers.status, '1'),
    ne(wlCustomers.customerId, viewerId),
    artistMatch(keyword),
)

const artistQuery = (fields) => db
    .select(fields)
    .from(wlCustomers)
    .leftJoin(wlPortfolio, and(eq(wlPortfolio.customerId, wlCustomers.customerId), latestPortfolio))

// Active organizations by name or city
const organizationWhere = (keyword) => and(
    eq(wlCustomers.customerType, '2'),
    eq(wlCustomers.status, '1'),
    sql`(${wlCustomers.organizationName} LIKE ${like(keyword)} OR ${wlCustomers.city} LIKE ${like(keyword)})`,
)

const total = sql`COUNT(*)`.mapWith(Number)

// Results of every tab (the counts under the tab names)
const countResults = async (viewerId, keyword) => {
    const [[opportunities], [artists], [organizations], [projects]] = await Promise.all([
        projectQuery({ total }).where(and(openProject, projectMatch(keyword))),
        artistQuery({ total }).where(artistWhere(viewerId, keyword)),
        db.select({ total }).from(wlCustomers).where(organizationWhere(keyword)),
        projectQuery({ total }).where(and(completedProject, projectMatch(keyword))),
    ])
    return {
        opportunities: opportunities.total,
        artists: artists.total,
        organizations: organizations.total,
        projects: projects.total,
    }
}

// Artists: verified first, then by name
const listArtists = async (viewerId, keyword, { limit, offset }) => artistQuery({
    customerId: wlCustomers.customerId,
    firstName: wlCustomers.firstName,
    lastName: wlCustomers.lastName,
    profileImage: wlCustomers.profileImage,
    verificationStatus: wlCustomers.verificationStatus,
    city: wlCustomers.city,
    state: wlCustomers.state,
    skillIds: wlPortfolio.skillId,
    isFollowing: sql`EXISTS (SELECT 1 FROM wl_customer_follows AS viewer_follow
        WHERE viewer_follow.follower_id = ${viewerId} AND viewer_follow.following_id = wl_customers.customer_id)`
        .mapWith((value) => Number(value) === 1),
})
    .where(artistWhere(viewerId, keyword))
    .orderBy(sql`${wlCustomers.verificationStatus} = 'verified' DESC`, asc(wlCustomers.firstName), asc(wlCustomers.lastName), asc(wlCustomers.customerId))
    .limit(limit)
    .offset(offset)

// Organizations: verified first, then most open projects, then by name
const listOrganizations = async (keyword, { limit, offset }) => {
    const openCount = sql`(SELECT COUNT(*) FROM wl_projects AS open_project
        WHERE open_project.customer_id = wl_customers.customer_id AND open_project.status = 'published'
        AND open_project.application_deadline > NOW())`

    return db
        .select({
            customerId: wlCustomers.customerId,
            organizationName: wlCustomers.organizationName,
            profileImage: wlCustomers.profileImage,
            verificationStatus: wlCustomers.verificationStatus,
            city: wlCustomers.city,
            state: wlCustomers.state,
            openProjectsCount: sql`${openCount}`.mapWith(Number),
        })
        .from(wlCustomers)
        .where(organizationWhere(keyword))
        .orderBy(sql`${wlCustomers.verificationStatus} = 'verified' DESC`, desc(openCount), asc(wlCustomers.organizationName))
        .limit(limit)
        .offset(offset)
}

// Past projects, most recently ended first
const listProjects = async (talentId, keyword, { limit, offset }) => projectQuery({
    ...projectFields(talentId),
    status: wlProjects.status,
    endDate: wlProjects.endDate,
})
    .where(and(completedProject, projectMatch(keyword)))
    .orderBy(desc(wlProjects.endDate), desc(wlProjects.projectId))
    .limit(limit)
    .offset(offset)

// ---------- Add location: organizations by name / city / state, and near the user's location ----------

// Case-insensitive partial match (LOWER: also for columns with a case-sensitive collation)
const lowerLike = (column, value) => sql`LOWER(${column}) LIKE ${like(value.toLowerCase())}`
const sameText = (column, value) => sql`LOWER(TRIM(${column})) = ${value.trim().toLowerCase()}`

// 1 = same city (and state when known), 2 = same state, 3 = same country, 4 = elsewhere
const nearRank = (location) => {
    const cityMatch = location.city
        ? and(sameText(wlCustomers.city, location.city), location.state ? sameText(wlCustomers.state, location.state) : undefined)
        : sql`FALSE`
    const stateMatch = location.state ? sameText(wlCustomers.state, location.state) : sql`FALSE`
    const countryMatch = location.country ? sameText(wlCustomers.country, location.country) : sql`FALSE`
    return sql`CASE WHEN ${cityMatch} THEN 1 WHEN ${stateMatch} THEN 2 WHEN ${countryMatch} THEN 3 ELSE 4 END`
}

// search: organization name, city or state; location { city, state, country } from the device (any may be missing).
// With a search: matches, nearest first. Without: only organizations in the same city / state / country, nearest first.
const listOrganizationsByLocation = async ({ search, location }, { limit, offset }) => {
    const hasLocation = Boolean(location.city || location.state || location.country)
    const rank = hasLocation ? nearRank(location) : sql`4`
    const where = and(
        eq(wlCustomers.customerType, '2'),
        eq(wlCustomers.status, '1'),
        search
            ? sql`(${lowerLike(wlCustomers.organizationName, search)} OR ${lowerLike(wlCustomers.city, search)} OR ${lowerLike(wlCustomers.state, search)})`
            : sql`${rank} < 4`,
    )
    const openCount = sql`(SELECT COUNT(*) FROM wl_projects AS open_project
        WHERE open_project.customer_id = wl_customers.customer_id AND open_project.status = 'published'
        AND open_project.application_deadline > NOW())`

    const [rows, [{ count }]] = await Promise.all([
        db.select({
            customerId: wlCustomers.customerId,
            organizationName: wlCustomers.organizationName,
            profileImage: wlCustomers.profileImage,
            verificationStatus: wlCustomers.verificationStatus,
            city: wlCustomers.city,
            state: wlCustomers.state,
            country: wlCustomers.country,
            nearRank: sql`${rank}`.mapWith(Number),
            openProjectsCount: sql`${openCount}`.mapWith(Number),
        })
            .from(wlCustomers)
            .where(where)
            .orderBy(
                sql`${rank}`,
                // Name starting with the search before a match elsewhere
                search ? sql`LOWER(${wlCustomers.organizationName}) LIKE ${`${search.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`} DESC` : sql`1`,
                sql`${wlCustomers.verificationStatus} = 'verified' DESC`,
                asc(wlCustomers.organizationName),
                asc(wlCustomers.customerId),
            )
            .limit(limit)
            .offset(offset),
        db.select({ count: total }).from(wlCustomers).where(where),
    ])
    return { rows, total: count }
}

module.exports = {
    listOrganizationsByLocation,
    listRecentSearches,
    saveSearch,
    deleteSearches,
    listTrendingCategories,
    countResults,
    listArtists,
    listOrganizations,
    listProjects,
}
