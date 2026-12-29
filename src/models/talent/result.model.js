const { and, asc, desc, eq, inArray, isNotNull, ne, sql } = require('drizzle-orm')
const { alias } = require('drizzle-orm/mysql-core')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlProjects } = require('../../schema/wl-projects')
const { wlProjectRounds } = require('../../schema/wl-project-rounds')
const { wlProjectApplications } = require('../../schema/wl-project-applications')
const { wlApplicationRounds } = require('../../schema/wl-application-rounds')
const { wlTalentCategories } = require('../../schema/wl-talent-categories')

// The organization of the project and the talent of an application are both wl_customers rows
const organization = alias(wlCustomers, 'organization')
const talent = alias(wlCustomers, 'talent')

// Results are shown once announced, for published / closed projects of active organizations
const announced = and(
    isNotNull(wlProjects.resultsAnnouncedAt),
    ne(wlProjects.status, 'draft'),
    eq(organization.status, '1'),
)

const projectColumns = {
    projectId: wlProjects.projectId,
    projectName: wlProjects.projectName,
    coverImage: wlProjects.coverImage,
    openingsRole: wlProjects.openingsRole,
    categoryId: wlProjects.categoryId,
    resultsAnnouncedAt: wlProjects.resultsAnnouncedAt,
    organizationName: organization.organizationName,
}

const myApplicationJoin = (customerId) => and(
    eq(wlProjectApplications.projectId, wlProjects.projectId),
    eq(wlProjectApplications.customerId, customerId),
    ne(wlProjectApplications.status, 'draft'),
)

const total = async (query) => {
    const [row] = await query
    return row?.total ?? 0
}

// Latest (all announced projects) or My Results (only the talent's): newest first, with the talent's result
const listResults = async (customerId, { mine, excludeProjectId }, { limit, offset }) => {
    const where = and(announced, excludeProjectId ? ne(wlProjects.projectId, excludeProjectId) : undefined)
    const base = (columns) => {
        const query = db.select(columns).from(wlProjects).innerJoin(organization, eq(organization.customerId, wlProjects.customerId))
        return mine
            ? query.innerJoin(wlProjectApplications, myApplicationJoin(customerId))
            : query.leftJoin(wlProjectApplications, myApplicationJoin(customerId))
    }

    const [rows, count] = await Promise.all([
        base({ ...projectColumns, myStatus: wlProjectApplications.status, myPosition: wlProjectApplications.resultPosition })
            .where(where)
            .orderBy(desc(wlProjects.resultsAnnouncedAt), desc(wlProjects.projectId))
            .limit(limit)
            .offset(offset),
        total(base({ total: sql`COUNT(*)`.mapWith(Number) }).where(where)),
    ])
    return { rows, total: count }
}

const talentColumns = {
    customerId: talent.customerId,
    firstName: talent.firstName,
    lastName: talent.lastName,
    city: talent.city,
    profileImage: talent.profileImage,
    score: wlProjectApplications.score,
    resultPosition: wlProjectApplications.resultPosition,
}

// Winners: the winner of each announced project, newest first
const listWinners = async ({ limit, offset }) => {
    const base = (columns) => db.select(columns)
        .from(wlProjectApplications)
        .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
        .innerJoin(organization, eq(organization.customerId, wlProjects.customerId))
        .innerJoin(talent, eq(talent.customerId, wlProjectApplications.customerId))
        .where(and(announced, eq(wlProjectApplications.resultPosition, 'winner')))

    const [rows, count] = await Promise.all([
        base({ ...projectColumns, ...talentColumns })
            .orderBy(desc(wlProjects.resultsAnnouncedAt), desc(wlProjects.projectId), desc(wlProjectApplications.score))
            .limit(limit)
            .offset(offset),
        total(base({ total: sql`COUNT(*)`.mapWith(Number) })),
    ])
    return { rows, total: count }
}

// The talent's latest selection announced in the last 7 days (the "NEW · YOU'RE SELECTED" card), or null
const findNewSelection = async (customerId) => {
    const [row] = await db.select({ ...projectColumns, myStatus: wlProjectApplications.status, myPosition: wlProjectApplications.resultPosition })
        .from(wlProjects)
        .innerJoin(organization, eq(organization.customerId, wlProjects.customerId))
        .innerJoin(wlProjectApplications, myApplicationJoin(customerId))
        .where(and(
            announced,
            eq(wlProjectApplications.status, 'selected'),
            sql`${wlProjects.resultsAnnouncedAt} >= NOW() - INTERVAL 7 DAY`,
        ))
        .orderBy(desc(wlProjects.resultsAnnouncedAt))
        .limit(1)
    return row ?? null
}

// An announced project with the talent's application, the number of entries and rounds (null when not announced)
const findResultProject = async (projectId, customerId) => {
    const [project] = await db.select({
        ...projectColumns,
        applicationId: wlProjectApplications.applicationId,
        myStatus: wlProjectApplications.status,
        myScore: wlProjectApplications.score,
        myPosition: wlProjectApplications.resultPosition,
        myFeedback: wlProjectApplications.resultFeedback,
        // Submitted applications the organization received (not waiting for the fee)
        entriesCount: sql`(SELECT COUNT(*) FROM wl_project_applications AS entry WHERE entry.project_id = wl_projects.project_id
            AND entry.status <> 'draft' AND entry.payment_status <> 'pending')`.mapWith(Number),
        roundsCount: sql`(SELECT COUNT(*) FROM wl_project_rounds AS project_round WHERE project_round.project_id = wl_projects.project_id)`
            .mapWith(Number),
    })
        .from(wlProjects)
        .innerJoin(organization, eq(organization.customerId, wlProjects.customerId))
        .leftJoin(wlProjectApplications, myApplicationJoin(customerId))
        .where(and(eq(wlProjects.projectId, projectId), announced))
        .limit(1)
    if (!project) return null

    // The highest round the talent attended / was scheduled for
    let roundReached = null
    if (project.applicationId) {
        const [row] = await db.select({ round: sql`MAX(${wlApplicationRounds.roundNumber})`.mapWith(Number) })
            .from(wlApplicationRounds)
            .where(and(eq(wlApplicationRounds.applicationId, project.applicationId), ne(wlApplicationRounds.status, 'absent')))
        roundReached = row?.round || null
    }
    return { ...project, roundReached }
}

// Applicants of a project by score (not yet scored last): winner, runner up or the shortlisted candidates
const RESULT_GROUPS = {
    winner: eq(wlProjectApplications.resultPosition, 'winner'),
    runner_up: eq(wlProjectApplications.resultPosition, 'runner_up'),
    shortlisted: inArray(wlProjectApplications.status, ['shortlisted', 'selected']),
}

const listProjectTalents = async (projectId, group, limit) => {
    const where = and(eq(wlProjectApplications.projectId, projectId), RESULT_GROUPS[group])
    const [rows, count] = await Promise.all([
        db.select(talentColumns)
            .from(wlProjectApplications)
            .innerJoin(talent, eq(talent.customerId, wlProjectApplications.customerId))
            .where(where)
            .orderBy(sql`${wlProjectApplications.score} IS NULL`, desc(wlProjectApplications.score), asc(wlProjectApplications.applicationId))
            .limit(limit),
        total(db.select({ total: sql`COUNT(*)`.mapWith(Number) }).from(wlProjectApplications).where(where)),
    ])
    return { rows, total: count }
}

// Participation History: every submitted application of the talent with its project and the rounds attended
const listParticipation = async (customerId) => {
    const applications = await db.select({
        applicationId: wlProjectApplications.applicationId,
        status: wlProjectApplications.status,
        appliedAt: wlProjectApplications.appliedAt,
        resultPosition: wlProjectApplications.resultPosition,
        projectId: wlProjects.projectId,
        projectName: wlProjects.projectName,
        categoryId: wlProjects.categoryId,
        categoryName: wlTalentCategories.categoryName,
        endDate: wlProjects.endDate,
        projectStatus: wlProjects.status,
        resultsAnnouncedAt: wlProjects.resultsAnnouncedAt,
    })
        .from(wlProjectApplications)
        .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
        .leftJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlProjects.categoryId))
        .where(and(eq(wlProjectApplications.customerId, customerId), ne(wlProjectApplications.status, 'draft')))
    if (!applications.length) return { applications, rounds: [] }

    const rounds = await db.select({
        applicationId: wlApplicationRounds.applicationId,
        roundNumber: wlApplicationRounds.roundNumber,
        status: wlApplicationRounds.status,
        roundName: wlProjectRounds.roundName,
        roundDate: wlProjectRounds.roundDate,
    })
        .from(wlApplicationRounds)
        .innerJoin(wlProjectApplications, eq(wlProjectApplications.applicationId, wlApplicationRounds.applicationId))
        .innerJoin(wlProjectRounds, and(
            eq(wlProjectRounds.projectId, wlProjectApplications.projectId),
            eq(wlProjectRounds.roundNumber, wlApplicationRounds.roundNumber),
        ))
        .where(and(
            inArray(wlApplicationRounds.applicationId, applications.map((application) => application.applicationId)),
            eq(wlApplicationRounds.status, 'completed'),
        ))
    return { applications, rounds }
}

module.exports = { listResults, listWinners, findNewSelection, findResultProject, listProjectTalents, listParticipation }
