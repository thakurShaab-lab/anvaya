const { and, asc, desc, eq, inArray, ne, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlProjects } = require('../../schema/wl-projects')
const { wlProjectRounds } = require('../../schema/wl-project-rounds')
const { wlProjectApplications } = require('../../schema/wl-project-applications')
const { wlApplicationRounds } = require('../../schema/wl-application-rounds')
const { wlApplicationStatusHistory } = require('../../schema/wl-application-status-history')

// My Applications tabs (drafts are never shown)
const TAB_STATUSES = {
    applied: ['applied', 'under_review'],
    shortlisted: ['shortlisted'],
    selected: ['selected'],
    rejected: ['rejected'],
}

const applicationColumns = {
    applicationId: wlProjectApplications.applicationId,
    status: wlProjectApplications.status,
    paymentStatus: wlProjectApplications.paymentStatus,
    appliedAt: wlProjectApplications.appliedAt,
    projectId: wlProjects.projectId,
    projectName: wlProjects.projectName,
    coverImage: wlProjects.coverImage,
    endDate: wlProjects.endDate,
    organizationName: wlCustomers.organizationName,
    // Closed, or its end date has passed (same as the organization's Completed projects)
    projectEnded: sql`(${wlProjects.status} = 'closed' OR (${wlProjects.endDate} IS NOT NULL AND ${wlProjects.endDate} < CURDATE()))`
        .mapWith((value) => Number(value) === 1),
}

const baseQuery = (columns) => db
    .select(columns)
    .from(wlProjectApplications)
    .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjects.customerId))

const submittedBy = (customerId) => and(
    eq(wlProjectApplications.customerId, customerId),
    ne(wlProjectApplications.status, 'draft'),
)

// My Applications: newest first, with the number in each tab
const listMyApplications = async (customerId, tab, { limit, offset }) => {
    const where = TAB_STATUSES[tab]
        ? and(submittedBy(customerId), inArray(wlProjectApplications.status, TAB_STATUSES[tab]))
        : submittedBy(customerId)

    const statusCount = (statuses) => sql`COALESCE(SUM(${inArray(wlProjectApplications.status, statuses)}), 0)`.mapWith(Number)
    const [rows, [counts]] = await Promise.all([
        baseQuery(applicationColumns)
            .where(where)
            .orderBy(desc(wlProjectApplications.appliedAt), desc(wlProjectApplications.applicationId))
            .limit(limit)
            .offset(offset),
        db.select({
            all: sql`COUNT(*)`.mapWith(Number),
            ...Object.fromEntries(Object.entries(TAB_STATUSES).map(([key, statuses]) => [key, statusCount(statuses)])),
        })
            .from(wlProjectApplications)
            .where(submittedBy(customerId)),
    ])
    return { rows, counts, total: TAB_STATUSES[tab] ? counts[tab] : counts.all }
}

// One submitted application of the talent with the project's rounds, the talent's round results and the
// latest date of each status (null when not found)
const findMyApplication = async (applicationId, customerId) => {
    const [application] = await baseQuery({
        ...applicationColumns,
        // Rejected: the organization's reason (table name written out inside the subquery) and note
        rejectReason: sql`(SELECT reject_reason.reason_name FROM wl_reject_reasons AS reject_reason
            WHERE reject_reason.reason_id = wl_project_applications.reject_reason_id)`,
        rejectNote: wlProjectApplications.rejectNote,
    })
        .where(and(eq(wlProjectApplications.applicationId, applicationId), submittedBy(customerId)))
        .limit(1)
    if (!application) return null

    const [rounds, results, history] = await Promise.all([
        db.select({
            roundNumber: wlProjectRounds.roundNumber,
            roundName: wlProjectRounds.roundName,
            roundType: wlProjectRounds.roundType,
            mode: wlProjectRounds.mode,
            roundDate: wlProjectRounds.roundDate,
            startTime: wlProjectRounds.startTime,
            reportingTime: wlProjectRounds.reportingTime,
            city: wlProjectRounds.city,
            venue: wlProjectRounds.venue,
            durationMinutes: wlProjectRounds.durationMinutes,
            instructions: wlProjectRounds.instructions,
            documentsToCarry: wlProjectRounds.documentsToCarry,
            contactName: wlProjectRounds.contactName,
            contactRole: wlProjectRounds.contactRole,
            contactPhone: wlProjectRounds.contactPhone,
        })
            .from(wlProjectRounds)
            .where(eq(wlProjectRounds.projectId, application.projectId))
            .orderBy(asc(wlProjectRounds.roundNumber)),
        db.select({
            roundNumber: wlApplicationRounds.roundNumber,
            status: wlApplicationRounds.status,
            score: wlApplicationRounds.score,
            remarks: wlApplicationRounds.remarks,
            // The talent's own audition slot (date NULL = the round date) and invitation status
            slotDate: wlApplicationRounds.slotDate,
            slotTime: wlApplicationRounds.slotTime,
            inviteStatus: wlApplicationRounds.inviteStatus,
            rescheduleNote: wlApplicationRounds.rescheduleNote,
            createdAt: wlApplicationRounds.createdAt,
            updatedAt: wlApplicationRounds.updatedAt,
        })
            .from(wlApplicationRounds)
            .where(eq(wlApplicationRounds.applicationId, applicationId)),
        db.select({
            status: wlApplicationStatusHistory.status,
            changedAt: sql`MAX(${wlApplicationStatusHistory.createdAt})`.mapWith(String),
        })
            .from(wlApplicationStatusHistory)
            .where(eq(wlApplicationStatusHistory.applicationId, applicationId))
            .groupBy(wlApplicationStatusHistory.status),
    ])

    return {
        ...application,
        rounds,
        results,
        statusDates: Object.fromEntries(history.map((row) => [row.status, row.changedAt])),
    }
}

module.exports = { TAB_STATUSES, listMyApplications, findMyApplication }
