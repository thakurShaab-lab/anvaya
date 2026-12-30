const { z } = require('zod')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { IMAGE_DIRS, resolveImages, projectData } = require('./home.controller')
const { SOUTH_INDIA_STATES } = require('./application.controller')
const { findTalent } = require('./opportunity.controller')
const { cleanText } = require('./register.validation')
const { splitIds } = require('../../models/talent/register.model')
const { findSkillNames } = require('../../models/organization/applicant.model')
const opportunityModel = require('../../models/talent/opportunity.model')
const searchModel = require('../../models/talent/search.model')

const { id, integer, choice, withDefault, baseFields } = fields

// Result tabs, in screen order
const TABS = [
    { value: 'opportunities', label: 'Opportunities' },
    { value: 'artists', label: 'Artists' },
    { value: 'organizations', label: 'Organizations' },
    { value: 'projects', label: 'Projects' },
]

const keyword = z.string({ error: 'Search keyword is required' })
    .transform(cleanText)
    .pipe(z.string().min(1, 'Search keyword is required').max(100, 'Search keyword must be 100 characters or less'))

const homeSchema = z.strictObject({ ...baseFields })
const searchSchema = z.strictObject({
    ...baseFields,
    keyword,
    tab: withDefault('opportunities', choice('Tab', TABS.map((tab) => tab.value))),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
})
const deleteSchema = z.strictObject({ ...baseFields, search_id: id('Search ID') })

const fullName = (person) => `${person.firstName || ''} ${person.lastName || ''}`.trim()
// "Kathak & Mohiniyattam · Kochi"
const artistSubtitle = (skills, city) => [skills.slice(0, 2).join(' & '), city].filter(Boolean).join(' · ')
const place = (row) => [row.city, row.state].filter(Boolean).join(', ')

// ---------- Tab results ----------

const searchOpportunities = async (req, talent, data, paging) => {
    const inSouthIndia = SOUTH_INDIA_STATES.includes(String(talent.state || '').trim().toLowerCase())
    const { rows } = await opportunityModel.listOpportunities(talent, inSouthIndia, { search: data.keyword }, { sort: 'popularity', ...paging })
    const image = await resolveImages(req, rows.flatMap((project) => [
        [IMAGE_DIRS.project, project.coverImage],
        [IMAGE_DIRS.customer, project.organizationLogo],
    ]))
    return rows.map((project) => ({ ...projectData(image)(project), is_eligible: project.isEligible, is_saved: project.isSaved }))
}

const searchArtists = async (req, talent, data, paging) => {
    const rows = await searchModel.listArtists(talent.customerId, data.keyword, paging)
    const skillIds = rows.map((row) => splitIds(row.skillIds))
    const [skillNames, image] = await Promise.all([
        findSkillNames([...new Set(skillIds.flat())]),
        resolveImages(req, rows.map((row) => [IMAGE_DIRS.customer, row.profileImage])),
    ])
    return rows.map((row, index) => {
        const skills = skillIds[index].map((skillId) => skillNames.get(skillId)).filter(Boolean)
        return {
            customer_id: row.customerId,
            name: fullName(row),
            profile_image: image(IMAGE_DIRS.customer, row.profileImage),
            is_verified: row.verificationStatus === 'verified',
            skills,
            city: row.city,
            state: row.state,
            subtitle: artistSubtitle(skills, row.city),
            // Follow button: POST /talent/follow
            is_following: row.isFollowing,
        }
    })
}

const searchOrganizations = async (req, talent, data, paging) => {
    const rows = await searchModel.listOrganizations(data.keyword, paging)
    const image = await resolveImages(req, rows.map((row) => [IMAGE_DIRS.customer, row.profileImage]))
    return rows.map((row) => ({
        customer_id: row.customerId,
        name: row.organizationName,
        logo: image(IMAGE_DIRS.customer, row.profileImage),
        is_verified: row.verificationStatus === 'verified',
        city: row.city,
        state: row.state,
        open_projects_count: row.openProjectsCount,
        subtitle: [place(row), `${row.openProjectsCount} open`].filter(Boolean).join(' · '),
    }))
}

const searchProjects = async (req, talent, data, paging) => {
    const rows = await searchModel.listProjects(talent.customerId, data.keyword, paging)
    const image = await resolveImages(req, rows.flatMap((project) => [
        [IMAGE_DIRS.project, project.coverImage],
        [IMAGE_DIRS.customer, project.organizationLogo],
    ]))
    return rows.map((project) => ({ ...projectData(image)(project), end_date: project.endDate, stage: 'completed' }))
}

const TAB_SEARCH = {
    opportunities: searchOpportunities,
    artists: searchArtists,
    organizations: searchOrganizations,
    projects: searchProjects,
}

// ---------- Controllers ----------

// POST /search/home: Search screen before typing (recent searches, trending categories)
const getSearchHome = async (req, res) => {
    const result = homeSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const talent = await findTalent(req, res, data)
        if (!talent) return undefined

        const [recent, categories] = await Promise.all([
            searchModel.listRecentSearches(data.customer_id),
            searchModel.listTrendingCategories(),
        ])
        const image = await resolveImages(req, categories.map((category) => [IMAGE_DIRS.category, category.categoryIcon]))

        return res.status(200).json({
            success: true,
            message: 'Search page fetched successfully',
            data: {
                recent_searches: recent.map((search) => ({ search_id: search.searchId, keyword: search.keyword, searched_at: search.searchedAt })),
                // Tap: open the category's opportunities (POST /opportunity/list with category_id)
                trending_categories: categories.map((category) => ({
                    category_id: category.categoryId,
                    category_name: category.categoryName,
                    image: image(IMAGE_DIRS.category, category.categoryIcon),
                    open_count: category.openCount,
                    open_text: `${category.openCount} open`,
                })),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Search page fetch')
    }
}

// POST /search: results of one tab, with the counts of every tab; saves the keyword in recent searches
const search = async (req, res) => {
    const result = searchSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const talent = await findTalent(req, res, data)
        if (!talent) return undefined

        const paging = { limit: data.limit, offset: (data.page - 1) * data.limit }
        const [counts, results] = await Promise.all([
            searchModel.countResults(talent.customerId, data.keyword),
            TAB_SEARCH[data.tab](req, talent, data, paging),
            data.page === 1 ? searchModel.saveSearch(talent.customerId, data.keyword) : null,
        ])
        const total = counts[data.tab]

        return res.status(200).json({
            success: true,
            message: total ? 'Search results fetched successfully' : 'No results found',
            data: {
                keyword: data.keyword,
                tabs: TABS.map((tab) => ({ ...tab, count: counts[tab.value] })),
                selected_tab: data.tab,
                total,
                page: data.page,
                limit: data.limit,
                total_pages: Math.ceil(total / data.limit),
                results,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Search')
    }
}

// POST /search/recent/delete: the × of one recent search
const deleteRecentSearch = async (req, res) => {
    const result = deleteSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const talent = await findTalent(req, res, data)
        if (!talent) return undefined

        const removed = await searchModel.deleteSearches(data.customer_id, data.search_id)
        if (!removed) return sendError(res, 404, 'Recent search not found', 'search_id')
        return res.status(200).json({ success: true, message: 'Recent search removed', data: { search_id: data.search_id } })
    } catch (error) {
        return handleServerError(res, error, 'Recent search delete')
    }
}

// POST /search/recent/clear: "Clear"
const clearRecentSearches = async (req, res) => {
    const result = homeSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const talent = await findTalent(req, res, data)
        if (!talent) return undefined

        const removed = await searchModel.deleteSearches(data.customer_id)
        return res.status(200).json({
            success: true,
            message: removed ? 'Recent searches cleared' : 'No recent searches',
            data: { removed_count: removed },
        })
    } catch (error) {
        return handleServerError(res, error, 'Recent searches clear')
    }
}

module.exports = { getSearchHome, search, deleteRecentSearch, clearRecentSearches }
