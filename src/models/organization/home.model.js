const { and, desc, eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlProjects } = require('../../schema/wl-projects')
const { wlProjectApplications } = require('../../schema/wl-project-applications')

// Applications the organization sees: submitted (not a draft) and free or paid (not waiting for the fee payment)
const SUBMITTED = "pa.status <> 'draft' AND pa.payment_status <> 'pending'"

// Header: organization name, logo, verified badge
const findOrganizationProfile = async (customerId) => {
    const [organization] = await db
        .select({
            organizationName: wlCustomers.organizationName,
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            profileImage: wlCustomers.profileImage,
            verificationStatus: wlCustomers.verificationStatus,
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)
    return organization || null
}

// The four cards: published projects, applicants (all projects), shortlisted, audition rounds from today on
// (table names written out: Drizzle leaves columns unqualified inside subqueries)
const findHomeStats = async (customerId) => {
    const [[stats]] = await db.execute(sql`
        SELECT
            (SELECT COUNT(*) FROM wl_projects p WHERE p.customer_id = ${customerId} AND p.status = 'published') AS active_projects,
            (SELECT COUNT(*) FROM wl_project_applications pa JOIN wl_projects p ON p.project_id = pa.project_id
                WHERE p.customer_id = ${customerId} AND ${sql.raw(SUBMITTED)}) AS total_applicants,
            (SELECT COUNT(*) FROM wl_project_applications pa JOIN wl_projects p ON p.project_id = pa.project_id
                WHERE p.customer_id = ${customerId} AND pa.status = 'shortlisted' AND ${sql.raw(SUBMITTED)}) AS shortlisted,
            (SELECT COUNT(*) FROM wl_project_rounds r JOIN wl_projects p ON p.project_id = r.project_id
                WHERE p.customer_id = ${customerId} AND p.status <> 'draft' AND r.round_date >= CURDATE()) AS upcoming_auditions`)
    return {
        activeProjects: Number(stats.active_projects),
        totalApplicants: Number(stats.total_applicants),
        shortlisted: Number(stats.shortlisted),
        upcomingAuditions: Number(stats.upcoming_auditions),
    }
}

// Recent applications (newest first) with how long ago they applied, in seconds (database clock)
const listRecentApplications = (customerId, limit) => db
    .select({
        applicationId: wlProjectApplications.applicationId,
        projectId: wlProjects.projectId,
        projectName: wlProjects.projectName,
        customerId: wlCustomers.customerId,
        firstName: wlCustomers.firstName,
        lastName: wlCustomers.lastName,
        profileImage: wlCustomers.profileImage,
        status: wlProjectApplications.status,
        appliedAt: wlProjectApplications.appliedAt,
        secondsAgo: sql`GREATEST(TIMESTAMPDIFF(SECOND, ${wlProjectApplications.appliedAt}, NOW()), 0)`.mapWith(Number),
    })
    .from(wlProjectApplications)
    .innerJoin(wlProjects, eq(wlProjects.projectId, wlProjectApplications.projectId))
    .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjectApplications.customerId))
    .where(and(
        eq(wlProjects.customerId, customerId),
        sql`${wlProjectApplications.status} <> 'draft' AND ${wlProjectApplications.paymentStatus} <> 'pending'`,
    ))
    .orderBy(desc(wlProjectApplications.appliedAt), desc(wlProjectApplications.applicationId))
    .limit(limit)

module.exports = { findOrganizationProfile, findHomeStats, listRecentApplications }
