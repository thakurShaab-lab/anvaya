const { and, asc, desc, eq, inArray, like, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlTalentCategories } = require('../../schema/wl-talent-categories')
const { wlTalentSkills } = require('../../schema/wl-talent-skills')
const { wlProjects } = require('../../schema/wl-projects')
const { wlProjectSkills } = require('../../schema/wl-project-skills')
const { wlProjectRounds } = require('../../schema/wl-project-rounds')
const { wlProjectDocuments } = require('../../schema/wl-project-documents')

const findCustomer = async (customerId) => {
    const [customer] = await db
        .select({
            customerType: wlCustomers.customerType,
            status: wlCustomers.status,
            appId: wlCustomers.appId,
            deviceId: wlCustomers.deviceId,
            verificationStatus: wlCustomers.verificationStatus,
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)

    return customer || null
}

const findActiveCategory = async (categoryId) => {
    const [category] = await db
        .select({ categoryId: wlTalentCategories.categoryId })
        .from(wlTalentCategories)
        .where(and(eq(wlTalentCategories.categoryId, categoryId), eq(wlTalentCategories.status, '1')))
        .limit(1)

    return category || null
}

// Active skills of the category among skillIds
const findActiveSkillIds = async (skillIds, categoryId) => {
    const rows = await db
        .select({ skillId: wlTalentSkills.skillId })
        .from(wlTalentSkills)
        .where(and(
            inArray(wlTalentSkills.skillId, skillIds),
            eq(wlTalentSkills.categoryId, categoryId),
            eq(wlTalentSkills.status, '1'),
        ))

    return rows.map((row) => row.skillId)
}

// True when the date time ('YYYY-MM-DD HH:mm:ss') is later than now (database time)
const isFuture = async (dateTime) => {
    const [rows] = await db.execute(sql`SELECT ${dateTime} > NOW() AS future`)
    return Number(rows[0].future) === 1
}

// Audition date = the first audition round's date. A published project can be edited until that date has passed
// (editing is allowed on the audition day itself, not from the next day).
// (table names written out: Drizzle leaves columns unqualified, which would compare the rounds table with itself)
const firstAuditionDate = sql`(
    SELECT MIN(audition_round.round_date) FROM wl_project_rounds AS audition_round
    WHERE audition_round.project_id = wl_projects.project_id
)`
const auditionDatePassed = sql`COALESCE(${firstAuditionDate} < CURDATE(), 0)`

// The organization's own project
const findProject = async (projectId, customerId) => {
    const [project] = await db
        .select({
            projectId: wlProjects.projectId,
            coverImage: wlProjects.coverImage,
            projectName: wlProjects.projectName,
            categoryId: wlProjects.categoryId,
            categoryName: wlTalentCategories.categoryName,
            description: wlProjects.description,
            openings: wlProjects.openings,
            openingsRole: wlProjects.openingsRole,
            locationType: wlProjects.locationType,
            city: wlProjects.city,
            state: wlProjects.state,
            venue: wlProjects.venue,
            startDate: wlProjects.startDate,
            endDate: wlProjects.endDate,
            applicationDeadline: wlProjects.applicationDeadline,
            minAge: wlProjects.minAge,
            maxAge: wlProjects.maxAge,
            gender: wlProjects.gender,
            minExperienceYears: wlProjects.minExperienceYears,
            restrictToSouthIndia: wlProjects.restrictToSouthIndia,
            otherCriteria: wlProjects.otherCriteria,
            scoringCriteria: wlProjects.scoringCriteria,
            rules: wlProjects.rules,
            isPaid: wlProjects.isPaid,
            applicationFee: wlProjects.applicationFee,
            refundIfRejected: wlProjects.refundIfRejected,
            talentPayment: wlProjects.talentPayment,
            status: wlProjects.status,
            publishedAt: wlProjects.publishedAt,
            firstAuditionDate: sql`${firstAuditionDate}`.mapWith((value) => value ?? null),
            auditionDatePassed: sql`${auditionDatePassed}`.mapWith((value) => Number(value) === 1),
            createdAt: wlProjects.createdAt,
            updatedAt: wlProjects.updatedAt,
        })
        .from(wlProjects)
        .leftJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlProjects.categoryId))
        .where(and(eq(wlProjects.projectId, projectId), eq(wlProjects.customerId, customerId)))
        .limit(1)

    return project || null
}

// Project with its skills, rounds and documents
const findProjectDetails = async (projectId, customerId) => {
    const project = await findProject(projectId, customerId)
    if (!project) return null

    const [skills, rounds, documents] = await Promise.all([
        db.select({ skillId: wlTalentSkills.skillId, skillName: wlTalentSkills.skillName })
            .from(wlProjectSkills)
            .innerJoin(wlTalentSkills, eq(wlTalentSkills.skillId, wlProjectSkills.skillId))
            .where(eq(wlProjectSkills.projectId, projectId))
            .orderBy(asc(wlTalentSkills.sortOrder), asc(wlTalentSkills.skillName)),
        db.select({
            roundId: wlProjectRounds.roundId,
            roundNumber: wlProjectRounds.roundNumber,
            roundName: wlProjectRounds.roundName,
            mode: wlProjectRounds.mode,
            roundDate: wlProjectRounds.roundDate,
            city: wlProjectRounds.city,
            venue: wlProjectRounds.venue,
            durationMinutes: wlProjectRounds.durationMinutes,
            slots: wlProjectRounds.slots,
            judges: wlProjectRounds.judges,
        })
            .from(wlProjectRounds)
            .where(eq(wlProjectRounds.projectId, projectId))
            .orderBy(asc(wlProjectRounds.roundNumber)),
        db.select({
            id: wlProjectDocuments.projectDocumentId,
            documentName: wlProjectDocuments.documentName,
            requirement: wlProjectDocuments.requirement,
        })
            .from(wlProjectDocuments)
            .where(eq(wlProjectDocuments.projectId, projectId))
            .orderBy(asc(wlProjectDocuments.sortOrder), asc(wlProjectDocuments.projectDocumentId)),
    ])

    return { ...project, skills, rounds, documents }
}

// Step 1 of a new project: creates the draft and returns its id
const createProject = async (customerId, values) => {
    const [result] = await db.insert(wlProjects).values({
        ...values,
        customerId,
        status: 'draft',
        createdAt: sql`NOW()`,
    })
    return result.insertId
}

// Editable = a draft, or a published project whose audition date has not passed yet
const isEditable = (project) => project.status === 'draft' || (project.status === 'published' && !project.auditionDatePassed)

// Locks the organization's project inside a transaction; null when it can no longer be edited
const lockEditable = async (tx, projectId, customerId) => {
    const [project] = await tx
        .select({
            status: wlProjects.status,
            categoryId: wlProjects.categoryId,
            auditionDatePassed: sql`${auditionDatePassed}`.mapWith((value) => Number(value) === 1),
        })
        .from(wlProjects)
        .where(and(eq(wlProjects.projectId, projectId), eq(wlProjects.customerId, customerId)))
        .for('update')

    return project && isEditable(project) ? project : null
}

// Updates the project's own columns; a changed category removes the required skills of the old category.
// False when the project can no longer be edited.
const updateProject = async (projectId, customerId, values) => db.transaction(async (tx) => {
    const project = await lockEditable(tx, projectId, customerId)
    if (!project) return false

    await tx.update(wlProjects).set({ ...values, updatedAt: sql`NOW()` }).where(eq(wlProjects.projectId, projectId))
    if (values.categoryId && values.categoryId !== project.categoryId) {
        await tx.delete(wlProjectSkills).where(eq(wlProjectSkills.projectId, projectId))
    }
    return true
})

// Steps 3, 4 and 5: the project's columns plus its list (skills / rounds / documents), replaced as a whole
const LIST_TABLES = {
    skills: wlProjectSkills,
    rounds: wlProjectRounds,
    documents: wlProjectDocuments,
}

const saveProjectWithList = async (projectId, customerId, values, listName, rows) => db.transaction(async (tx) => {
    const project = await lockEditable(tx, projectId, customerId)
    if (!project) return false

    const table = LIST_TABLES[listName]
    await tx.update(wlProjects).set({ ...values, updatedAt: sql`NOW()` }).where(eq(wlProjects.projectId, projectId))
    await tx.delete(table).where(eq(table.projectId, projectId))
    if (rows.length) {
        const withCreatedAt = listName === 'skills' ? {} : { createdAt: sql`NOW()` }
        await tx.insert(table).values(rows.map((row) => ({ ...row, ...withCreatedAt, projectId })))
    }
    return true
})

// Projects list tabs: active = published and not ended, draft, completed = closed or published and ended
const TAB_CONDITIONS = {
    active: sql`(${wlProjects.status} = 'published' AND (${wlProjects.endDate} IS NULL OR ${wlProjects.endDate} >= CURDATE()))`,
    draft: sql`${wlProjects.status} = 'draft'`,
    completed: sql`(${wlProjects.status} = 'closed' OR (${wlProjects.status} = 'published' AND ${wlProjects.endDate} < CURDATE()))`,
}

const TAB_ORDER = {
    // Next audition first
    active: [sql`${firstAuditionDate} IS NULL`, sql`${firstAuditionDate}`, desc(wlProjects.publishedAt)],
    draft: [desc(sql`COALESCE(${wlProjects.updatedAt}, ${wlProjects.createdAt})`)],
    completed: [desc(wlProjects.endDate), desc(wlProjects.projectId)],
}

// Name search; % and _ typed by the user are matched literally
const nameSearch = (search) => (search ? like(wlProjects.projectName, `%${search.replace(/[\\%_]/g, '\\$&')}%`) : undefined)

// Number of the organization's projects in each tab
const countProjectsByTab = async (customerId, search) => {
    const [counts] = await db
        .select({
            active: sql`COALESCE(SUM(${TAB_CONDITIONS.active}), 0)`.mapWith(Number),
            draft: sql`COALESCE(SUM(${TAB_CONDITIONS.draft}), 0)`.mapWith(Number),
            completed: sql`COALESCE(SUM(${TAB_CONDITIONS.completed}), 0)`.mapWith(Number),
        })
        .from(wlProjects)
        .where(and(eq(wlProjects.customerId, customerId), nameSearch(search)))

    return counts
}

// One page of the organization's projects in a tab
const listProjects = async (customerId, { tab, search, limit, offset }) => db
    .select({
        projectId: wlProjects.projectId,
        projectName: wlProjects.projectName,
        coverImage: wlProjects.coverImage,
        status: wlProjects.status,
        applicationDeadline: wlProjects.applicationDeadline,
        startDate: wlProjects.startDate,
        endDate: wlProjects.endDate,
        firstAuditionDate: sql`${firstAuditionDate}`.mapWith((value) => value ?? null),
        auditionDatePassed: sql`${auditionDatePassed}`.mapWith((value) => Number(value) === 1),
        deadlinePassed: sql`COALESCE(${wlProjects.applicationDeadline} <= NOW(), 0)`.mapWith((value) => Number(value) === 1),
        roundsCount: sql`(SELECT COUNT(*) FROM wl_project_rounds AS project_round WHERE project_round.project_id = wl_projects.project_id)`.mapWith(Number),
        // Not drafts, not waiting for the fee payment
        applicantsCount: sql`(SELECT COUNT(*) FROM wl_project_applications AS application WHERE application.project_id = wl_projects.project_id
            AND application.status <> 'draft' AND application.payment_status <> 'pending')`.mapWith(Number),
        shortlistedCount: sql`(SELECT COUNT(*) FROM wl_project_applications AS application
            WHERE application.project_id = wl_projects.project_id AND application.status = 'shortlisted')`.mapWith(Number),
        createdAt: wlProjects.createdAt,
        updatedAt: wlProjects.updatedAt,
    })
    .from(wlProjects)
    .where(and(eq(wlProjects.customerId, customerId), TAB_CONDITIONS[tab], nameSearch(search)))
    .orderBy(...TAB_ORDER[tab])
    .limit(limit)
    .offset(offset)

// Draft -> published; false when it is no longer a draft
const publishProject = async (projectId, customerId) => {
    const [result] = await db
        .update(wlProjects)
        .set({ status: 'published', publishedAt: sql`NOW()` })
        .where(and(
            eq(wlProjects.projectId, projectId),
            eq(wlProjects.customerId, customerId),
            eq(wlProjects.status, 'draft'),
        ))
    return result.affectedRows === 1
}

// Published -> closed (moves to the Completed tab; can no longer be edited). False when it is not published.
const closeProject = async (projectId, customerId) => {
    const [result] = await db
        .update(wlProjects)
        .set({ status: 'closed', updatedAt: sql`NOW()` })
        .where(and(
            eq(wlProjects.projectId, projectId),
            eq(wlProjects.customerId, customerId),
            eq(wlProjects.status, 'published'),
        ))
    return result.affectedRows === 1
}

module.exports = {
    findCustomer,
    findActiveCategory,
    findActiveSkillIds,
    isFuture,
    findProject,
    findProjectDetails,
    createProject,
    isEditable,
    updateProject,
    saveProjectWithList,
    countProjectsByTab,
    listProjects,
    publishProject,
    closeProject,
}
