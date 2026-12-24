const { and, asc, desc, eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlTalentCategories } = require('../../schema/wl-talent-categories')
const { wlProjects } = require('../../schema/wl-projects')
const { wlSavedProjects } = require('../../schema/wl-saved-projects')
const { applicantsCount, openProject, projectFields } = require('./home.model')
const { findProjectDetails } = require('../organization/project.model')

// Subqueries name their tables in full: Drizzle leaves columns unqualified inside sql`` subqueries.
const isSaved = (talentId) => sql`EXISTS (SELECT 1 FROM wl_saved_projects AS saved_project
    WHERE saved_project.project_id = wl_projects.project_id AND saved_project.customer_id = ${talentId})`
    .mapWith((value) => Number(value) === 1)

const like = (value) => `%${value.replace(/[\\%_]/g, '\\$&')}%`

// The same rules as POST /project/apply (age, gender, experience, South India, at least one required skill).
// A rule the profile has no data for (no date of birth, gender or experience) counts as not met.
const eligibleFor = (talent, inSouthIndia) => {
    const projectSkill = sql`SELECT 1 FROM wl_project_skills AS project_skill WHERE project_skill.project_id = wl_projects.project_id`
    return and(
        talent.age === null
            ? sql`(${wlProjects.minAge} IS NULL OR ${wlProjects.maxAge} IS NULL)`
            : sql`(${wlProjects.minAge} IS NULL OR ${wlProjects.maxAge} IS NULL OR ${talent.age} BETWEEN ${wlProjects.minAge} AND ${wlProjects.maxAge})`,
        talent.gender ? sql`${wlProjects.gender} IN ('any', ${talent.gender})` : eq(wlProjects.gender, 'any'),
        talent.experienceYears === null
            ? eq(wlProjects.minExperienceYears, 0)
            : sql`${wlProjects.minExperienceYears} <= ${talent.experienceYears}`,
        inSouthIndia ? undefined : eq(wlProjects.restrictToSouthIndia, '0'),
        talent.skillIds.length
            ? sql`(NOT EXISTS (${projectSkill}) OR EXISTS (${projectSkill} AND project_skill.skill_id IN (${sql.join(talent.skillIds.map((skillId) => sql`${skillId}`), sql`, `)})))`
            : sql`NOT EXISTS (${projectSkill})`,
    )
}

// filters: search, categoryId, state, projectType, auditionMonth { from, to }, deadlineDays, minAge, maxAge,
// eligibleOnly, freeOnly, organization
const filterWhere = (filters, eligible) => and(
    openProject,
    filters.search
        ? sql`(${wlProjects.projectName} LIKE ${like(filters.search)} OR ${wlCustomers.organizationName} LIKE ${like(filters.search)}
            OR ${wlTalentCategories.categoryName} LIKE ${like(filters.search)} OR ${wlProjects.city} LIKE ${like(filters.search)})`
        : undefined,
    filters.categoryId ? eq(wlProjects.categoryId, filters.categoryId) : undefined,
    filters.state ? eq(wlProjects.state, filters.state) : undefined,
    filters.projectType ? eq(wlProjects.locationType, filters.projectType) : undefined,
    filters.auditionMonth
        ? sql`EXISTS (SELECT 1 FROM wl_project_rounds AS month_round WHERE month_round.project_id = wl_projects.project_id
            AND month_round.round_date >= ${filters.auditionMonth.from} AND month_round.round_date < ${filters.auditionMonth.to})`
        : undefined,
    filters.deadlineDays ? sql`${wlProjects.applicationDeadline} <= NOW() + INTERVAL ${filters.deadlineDays} DAY` : undefined,
    // Age range: projects whose age range overlaps the chosen one (projects without an age limit always do)
    filters.maxAge ? sql`(${wlProjects.minAge} IS NULL OR ${wlProjects.minAge} <= ${filters.maxAge})` : undefined,
    filters.minAge ? sql`(${wlProjects.maxAge} IS NULL OR ${wlProjects.maxAge} >= ${filters.minAge})` : undefined,
    filters.eligibleOnly ? eligible : undefined,
    filters.freeOnly ? sql`COALESCE(${wlProjects.isPaid}, '0') = '0'` : undefined,
    filters.organization ? sql`${wlCustomers.organizationName} LIKE ${like(filters.organization)}` : undefined,
)

const SORTS = {
    popularity: [desc(applicantsCount), desc(wlProjects.publishedAt), desc(wlProjects.projectId)],
    newest: [desc(wlProjects.publishedAt), desc(wlProjects.projectId)],
}

// Open projects (published, application deadline ahead, organization active) for the talent, filtered and paged
const listOpportunities = async (talent, inSouthIndia, filters, { sort, limit, offset }) => {
    const eligible = eligibleFor(talent, inSouthIndia)
    const where = filterWhere(filters, eligible)

    const [rows, [{ total }]] = await Promise.all([
        db.select({
            ...projectFields(talent.customerId),
            minAge: wlProjects.minAge,
            maxAge: wlProjects.maxAge,
            gender: wlProjects.gender,
            talentPayment: wlProjects.talentPayment,
            isEligible: sql`(${eligible})`.mapWith((value) => Number(value) === 1),
            isSaved: isSaved(talent.customerId),
        })
            .from(wlProjects)
            .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjects.customerId))
            .leftJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlProjects.categoryId))
            .where(where)
            .orderBy(...SORTS[sort])
            .limit(limit)
            .offset(offset),
        db.select({ total: sql`COUNT(*)`.mapWith(Number) })
            .from(wlProjects)
            .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjects.customerId))
            .leftJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlProjects.categoryId))
            .where(where),
    ])
    return { rows, total }
}

// Filter dropdowns: states and audition months of the open projects
const findFilterOptions = async () => {
    const openJoin = (query) => query.from(wlProjects).innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjects.customerId))

    const [states, months] = await Promise.all([
        openJoin(db.selectDistinct({ state: wlProjects.state }))
            .where(and(openProject, sql`${wlProjects.state} IS NOT NULL AND ${wlProjects.state} <> ''`))
            .orderBy(asc(wlProjects.state)),
        db.selectDistinct({ month: sql`DATE_FORMAT(audition_month.round_date, '%Y-%m')`.mapWith(String) })
            .from(sql`wl_project_rounds AS audition_month`)
            .where(sql`audition_month.project_id IN (SELECT open_project.project_id FROM wl_projects AS open_project
                INNER JOIN wl_customers AS open_organization ON open_organization.customer_id = open_project.customer_id
                WHERE open_project.status = 'published' AND open_project.application_deadline > NOW() AND open_organization.status = '1')`)
            .orderBy(sql`1`),
    ])
    return { states: states.map((row) => row.state), auditionMonths: months.map((row) => row.month) }
}

// A project a talent can see: published or closed (not a draft), by an active organization.
// With its skills, audition rounds and documents (the organization's details query).
const findOpportunity = async (projectId, talentId) => {
    const [project] = await db
        .select({
            ...projectFields(talentId),
            customerId: wlProjects.customerId,
            status: wlProjects.status,
            talentPayment: wlProjects.talentPayment,
            isOpen: sql`(${wlProjects.status} = 'published' AND ${wlProjects.applicationDeadline} > NOW())`.mapWith((value) => Number(value) === 1),
            isSaved: isSaved(talentId),
        })
        .from(wlProjects)
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjects.customerId))
        .leftJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlProjects.categoryId))
        .where(and(
            eq(wlProjects.projectId, projectId),
            sql`${wlProjects.status} IN ('published', 'closed')`,
            eq(wlCustomers.status, '1'),
        ))
        .limit(1)
    if (!project) return null

    const details = await findProjectDetails(projectId, project.customerId)
    return { ...details, ...project }
}

// Bookmark on / off. Saving twice or removing an unsaved project changes nothing.
const setSaved = async (talentId, projectId, save) => {
    if (save) {
        await db.insert(wlSavedProjects)
            .values({ customerId: talentId, projectId, createdAt: sql`NOW()` })
            .onDuplicateKeyUpdate({ set: { projectId } })
        return
    }
    await db.delete(wlSavedProjects)
        .where(and(eq(wlSavedProjects.customerId, talentId), eq(wlSavedProjects.projectId, projectId)))
}

// Saved screen: the talent's saved projects that are still visible (published or closed, organization active),
// last saved first, paged
const listSaved = async (talent, inSouthIndia, { limit, offset }) => {
    const where = and(
        eq(wlSavedProjects.customerId, talent.customerId),
        sql`${wlProjects.status} IN ('published', 'closed')`,
        eq(wlCustomers.status, '1'),
    )
    const savedJoin = (query) => query
        .from(wlSavedProjects)
        .innerJoin(wlProjects, eq(wlProjects.projectId, wlSavedProjects.projectId))
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjects.customerId))

    const [rows, [{ total }]] = await Promise.all([
        savedJoin(db.select({
            ...projectFields(talent.customerId),
            talentPayment: wlProjects.talentPayment,
            isOpen: sql`(${wlProjects.status} = 'published' AND ${wlProjects.applicationDeadline} > NOW())`.mapWith((value) => Number(value) === 1),
            isEligible: sql`(${eligibleFor(talent, inSouthIndia)})`.mapWith((value) => Number(value) === 1),
            savedAt: wlSavedProjects.createdAt,
        }))
            .leftJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlProjects.categoryId))
            .where(where)
            .orderBy(desc(wlSavedProjects.createdAt), desc(wlSavedProjects.savedProjectId))
            .limit(limit)
            .offset(offset),
        savedJoin(db.select({ total: sql`COUNT(*)`.mapWith(Number) })).where(where),
    ])
    return { rows, total }
}

module.exports = { listOpportunities, findFilterOptions, findOpportunity, setSaved, listSaved }
