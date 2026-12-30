const { and, asc, desc, eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlExperienceLevels } = require('../../schema/wl-experience-levels')
const { wlTalentSkills } = require('../../schema/wl-talent-skills')
const { wlProjects } = require('../../schema/wl-projects')
const { wlProjectApplications } = require('../../schema/wl-project-applications')
const { wlApplicationStatusHistory } = require('../../schema/wl-application-status-history')
const { createNotifications } = require('../notification.model')

const applicantName = sql`TRIM(CONCAT(${wlCustomers.firstName}, ' ', ${wlCustomers.lastName}))`
const applicantAge = sql`TIMESTAMPDIFF(YEAR, ${wlCustomers.dateOfBirth}, CURDATE())`

// The talent's latest portfolio row (skills and experience level are saved there)
// (table names written out: Drizzle leaves columns unqualified inside subqueries)
const latestPortfolio = sql`${wlPortfolio.portfolioId} = (
    SELECT MAX(latest_portfolio.portfolio_id) FROM wl_portfolio AS latest_portfolio
    WHERE latest_portfolio.customer_id = wl_customers.customer_id
)`

// The organization's project (for the screen title and the access check)
const findProject = async (projectId, customerId) => {
    const [project] = await db
        .select({ projectId: wlProjects.projectId, projectName: wlProjects.projectName, status: wlProjects.status })
        .from(wlProjects)
        .where(and(eq(wlProjects.projectId, projectId), eq(wlProjects.customerId, customerId)))
        .limit(1)

    return project || null
}

// Applications the organization sees: submitted (not a draft) and free or paid (not waiting for the fee payment)
const submittedApplication = sql`(${wlProjectApplications.status} <> 'draft' AND ${wlProjectApplications.paymentStatus} <> 'pending')`

// filters: search, categoryId, skillId, minAge, maxAge, state, city, status
const filterConditions = (projectId, filters) => [
    eq(wlProjectApplications.projectId, projectId),
    submittedApplication,
    filters.status ? eq(wlProjectApplications.status, filters.status) : undefined,
    filters.search ? sql`${applicantName} LIKE ${`%${filters.search.replace(/[\\%_]/g, '\\$&')}%`}` : undefined,
    filters.categoryId ? sql`FIND_IN_SET(${filters.categoryId}, ${wlPortfolio.skillCatId})` : undefined,
    filters.skillId ? sql`FIND_IN_SET(${filters.skillId}, ${wlPortfolio.skillId})` : undefined,
    filters.minAge ? sql`${applicantAge} >= ${filters.minAge}` : undefined,
    filters.maxAge ? sql`${applicantAge} <= ${filters.maxAge}` : undefined,
    filters.state ? eq(wlCustomers.state, filters.state) : undefined,
    filters.city ? eq(wlCustomers.city, filters.city) : undefined,
]

const SORT_ORDER = {
    // Highest score first; not yet scored at the end
    score: [sql`${wlProjectApplications.score} IS NULL`, desc(wlProjectApplications.score), asc(wlProjectApplications.appliedAt)],
    newest: [desc(wlProjectApplications.appliedAt), desc(wlProjectApplications.applicationId)],
}

const applicantsQuery = (fields) => db
    .select(fields)
    .from(wlProjectApplications)
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
    .leftJoin(wlPortfolio, and(eq(wlPortfolio.customerId, wlCustomers.customerId), latestPortfolio))
    .leftJoin(wlExperienceLevels, sql`${wlExperienceLevels.experienceId} = ${wlPortfolio.experience}`)

// One page of applicants matching the filters, plus how many match
const listApplicants = async (projectId, filters, { sort, limit, offset }) => {
    const where = and(...filterConditions(projectId, filters))
    const [rows, [{ total }]] = await Promise.all([
        applicantsQuery({
            applicationId: wlProjectApplications.applicationId,
            customerId: wlCustomers.customerId,
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            profileImage: wlCustomers.profileImage,
            gender: wlCustomers.gender,
            age: sql`${applicantAge}`.mapWith((value) => (value === null ? null : Number(value))),
            city: wlCustomers.city,
            state: wlCustomers.state,
            skillIds: wlPortfolio.skillId,
            experienceLabel: wlExperienceLevels.experienceLabel,
            experienceYears: wlExperienceLevels.minYears,
            status: wlProjectApplications.status,
            score: wlProjectApplications.score,
            paymentStatus: wlProjectApplications.paymentStatus,
            appliedAt: wlProjectApplications.appliedAt,
        })
            .where(where)
            .orderBy(...SORT_ORDER[sort])
            .limit(limit)
            .offset(offset),
        applicantsQuery({ total: sql`COUNT(*)`.mapWith(Number) }).where(where),
    ])
    return { rows, total }
}

// Applicants of the project by status (header "Applicants · 318" and the Status filter)
const countByStatus = async (projectId) => {
    const [counts] = await db
        .select({
            total: sql`COUNT(*)`.mapWith(Number),
            applied: sql`COALESCE(SUM(${wlProjectApplications.status} = 'applied'), 0)`.mapWith(Number),
            shortlisted: sql`COALESCE(SUM(${wlProjectApplications.status} = 'shortlisted'), 0)`.mapWith(Number),
            rejected: sql`COALESCE(SUM(${wlProjectApplications.status} = 'rejected'), 0)`.mapWith(Number),
        })
        .from(wlProjectApplications)
        .where(and(eq(wlProjectApplications.projectId, projectId), submittedApplication))

    return counts
}

// States the applicants are from (options for the Location filter)
const findApplicantStates = async (projectId) => {
    const rows = await db
        .selectDistinct({ state: wlCustomers.state })
        .from(wlProjectApplications)
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
        .where(and(
            eq(wlProjectApplications.projectId, projectId),
            submittedApplication,
            sql`${wlCustomers.state} IS NOT NULL AND ${wlCustomers.state} <> ''`,
        ))
        .orderBy(asc(wlCustomers.state))

    return rows.map((row) => row.state)
}

// skillId -> skill name
const findSkillNames = async (skillIds) => {
    if (!skillIds.length) return new Map()
    const rows = await db
        .select({ skillId: wlTalentSkills.skillId, skillName: wlTalentSkills.skillName })
        .from(wlTalentSkills)
        .where(sql`${wlTalentSkills.skillId} IN ${skillIds}`)

    return new Map(rows.map((row) => [row.skillId, row.skillName]))
}

const findApplication = async (applicationId, projectId) => {
    const [application] = await db
        .select({ applicationId: wlProjectApplications.applicationId, status: wlProjectApplications.status })
        .from(wlProjectApplications)
        .where(and(
            eq(wlProjectApplications.applicationId, applicationId),
            eq(wlProjectApplications.projectId, projectId),
            submittedApplication,
        ))
        .limit(1)

    return application || null
}

// Talent notification of a status change (none when moved back to applied)
const STATUS_NOTIFICATIONS = {
    shortlisted: ['You have been shortlisted', 'Check your application for the next round details.'],
    rejected: ['Application update', 'Your application was not selected this time. Keep applying!'],
}

// Also saves the change in the status history (dates on the talent's Application Status timeline) and notifies the talent
const updateApplicationStatus = async (applicationId, projectId, status) => db.transaction(async (tx) => {
    const [result] = await tx
        .update(wlProjectApplications)
        .set({ status, updatedAt: sql`NOW()` })
        .where(and(eq(wlProjectApplications.applicationId, applicationId), eq(wlProjectApplications.projectId, projectId)))
    if (result.affectedRows === 0) return

    await tx.insert(wlApplicationStatusHistory).values({ applicationId, status, createdAt: sql`NOW()` })
    if (!STATUS_NOTIFICATIONS[status]) return
    const [application] = await tx
        .select({ customerId: wlProjectApplications.customerId, projectName: wlProjects.projectName })
        .from(wlProjectApplications)
        .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
        .where(eq(wlProjectApplications.applicationId, applicationId))
        .limit(1)
    const [title, message] = STATUS_NOTIFICATIONS[status]
    await createNotifications([{
        customerId: application.customerId,
        type: 'application',
        title,
        message: `${application.projectName} · ${message}`,
        referenceType: 'application',
        referenceId: applicationId,
    }], tx)
})

module.exports = {
    findProject,
    listApplicants,
    countByStatus,
    findApplicantStates,
    findSkillNames,
    findApplication,
    updateApplicationStatus,
}
