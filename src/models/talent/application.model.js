const { and, desc, eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlExperienceLevels } = require('../../schema/wl-experience-levels')
const { wlProjects } = require('../../schema/wl-projects')
const { wlProjectSkills } = require('../../schema/wl-project-skills')
const { wlProjectApplications } = require('../../schema/wl-project-applications')

const splitIds = (value) => (value ? String(value).split(',').map(Number).filter(Boolean) : [])

// The talent with what the eligibility check needs: age, gender, state, skills and experience
const findTalent = async (customerId) => {
    const [customer] = await db
        .select({
            customerType: wlCustomers.customerType,
            status: wlCustomers.status,
            appId: wlCustomers.appId,
            deviceId: wlCustomers.deviceId,
            gender: wlCustomers.gender,
            state: wlCustomers.state,
            age: sql`TIMESTAMPDIFF(YEAR, ${wlCustomers.dateOfBirth}, CURDATE())`.mapWith((value) => (value === null ? null : Number(value))),
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)
    if (!customer) return null

    const [portfolio] = await db
        .select({ skillId: wlPortfolio.skillId, experienceYears: wlExperienceLevels.minYears })
        .from(wlPortfolio)
        .leftJoin(wlExperienceLevels, sql`${wlExperienceLevels.experienceId} = ${wlPortfolio.experience}`)
        .where(eq(wlPortfolio.customerId, customerId))
        .orderBy(desc(wlPortfolio.portfolioId))
        .limit(1)

    return {
        ...customer,
        skillIds: splitIds(portfolio?.skillId),
        experienceYears: portfolio?.experienceYears ?? null,
    }
}

// The project with its eligibility rules; isOpen = published and the application deadline is ahead
const findProjectForApplication = async (projectId) => {
    const [project] = await db
        .select({
            projectId: wlProjects.projectId,
            projectName: wlProjects.projectName,
            status: wlProjects.status,
            isOpen: sql`(${wlProjects.status} = 'published' AND ${wlProjects.applicationDeadline} > NOW())`.mapWith((value) => Number(value) === 1),
            applicationDeadline: wlProjects.applicationDeadline,
            minAge: wlProjects.minAge,
            maxAge: wlProjects.maxAge,
            gender: wlProjects.gender,
            minExperienceYears: wlProjects.minExperienceYears,
            restrictToSouthIndia: wlProjects.restrictToSouthIndia,
            isPaid: wlProjects.isPaid,
            applicationFee: wlProjects.applicationFee,
        })
        .from(wlProjects)
        .where(eq(wlProjects.projectId, projectId))
        .limit(1)
    if (!project) return null

    const skills = await db
        .select({ skillId: wlProjectSkills.skillId })
        .from(wlProjectSkills)
        .where(eq(wlProjectSkills.projectId, projectId))

    return { ...project, skillIds: skills.map((row) => row.skillId) }
}

const findApplication = async (projectId, customerId) => {
    const [application] = await db
        .select({
            applicationId: wlProjectApplications.applicationId,
            status: wlProjectApplications.status,
            applicationFee: wlProjectApplications.applicationFee,
            paymentStatus: wlProjectApplications.paymentStatus,
            appliedAt: wlProjectApplications.appliedAt,
        })
        .from(wlProjectApplications)
        .where(and(eq(wlProjectApplications.projectId, projectId), eq(wlProjectApplications.customerId, customerId)))
        .limit(1)

    return application || null
}

// False when the talent has already applied (unique project + talent)
const createApplication = async (values) => {
    try {
        await db.insert(wlProjectApplications).values({ ...values, status: 'applied', appliedAt: sql`NOW()` })
        return true
    } catch (error) {
        if ((error.cause || error).code === 'ER_DUP_ENTRY') return false
        throw error
    }
}

module.exports = { findTalent, findProjectForApplication, findApplication, createApplication }
