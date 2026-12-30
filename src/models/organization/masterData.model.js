const { asc, desc, eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlTalentSkills } = require('../../schema/wl-talent-skills')
const { wlExperienceLevels } = require('../../schema/wl-experience-levels')
const { wlLanguages } = require('../../schema/wl-languages')
const { wlSpecializations } = require('../../schema/wl-specializations')
const { wlCustomersExperience } = require('../../schema/wl-customers-experience')
const { wlCustomers } = require('../../schema/wl-customers')

// Every list the API can return. To add a list, add one entry here:
//   key      -> name used in the request ("lists") and in the response
//   table    -> Drizzle table
//   columns  -> response key -> column
//   where    -> (customerId) => filter, e.g. active rows only or rows of the customer
//   orderBy  -> display order
const MASTER_LISTS = {
    talent_skills: {
        table: wlTalentSkills,
        columns: { id: wlTalentSkills.skillId, name: wlTalentSkills.skillName, category_id: wlTalentSkills.categoryId },
        where: () => eq(wlTalentSkills.status, '1'),
        orderBy: [asc(wlTalentSkills.sortOrder), asc(wlTalentSkills.skillName)],
    },
    experience_levels: {
        table: wlExperienceLevels,
        columns: {
            id: wlExperienceLevels.experienceId,
            name: wlExperienceLevels.experienceLabel,
            // 0 when not set
            min_years: sql`COALESCE(${wlExperienceLevels.minYears}, 0)`.mapWith(Number),
            max_years: sql`COALESCE(${wlExperienceLevels.maxYears}, 0)`.mapWith(Number),
        },
        where: () => eq(wlExperienceLevels.status, '1'),
        orderBy: [asc(wlExperienceLevels.sortOrder), asc(wlExperienceLevels.experienceLabel)],
    },
    languages: {
        table: wlLanguages,
        columns: { id: wlLanguages.languageId, name: wlLanguages.languageName },
        where: () => eq(wlLanguages.status, '1'),
        orderBy: [asc(wlLanguages.sortOrder), asc(wlLanguages.languageName)],
    },
    specializations: {
        table: wlSpecializations,
        columns: { id: wlSpecializations.specializationId, name: wlSpecializations.specializationName },
        where: () => eq(wlSpecializations.status, '1'),
        orderBy: [asc(wlSpecializations.sortOrder), asc(wlSpecializations.specializationName)],
    },
    // Work experience of the customer in the payload (latest first within the same sort order)
    customer_experience: {
        table: wlCustomersExperience,
        columns: {
            id: wlCustomersExperience.experienceId,
            role_title: wlCustomersExperience.roleTitle,
            organization_event: wlCustomersExperience.organizationEvent,
            start_date: wlCustomersExperience.startDate,
            end_date: wlCustomersExperience.endDate,
            is_current: wlCustomersExperience.isCurrent,
            description: wlCustomersExperience.description,
        },
        where: (customerId) => eq(wlCustomersExperience.customerId, customerId),
        orderBy: [asc(wlCustomersExperience.sortOrder), desc(wlCustomersExperience.startDate), desc(wlCustomersExperience.experienceId)],
    },
}

const MASTER_LIST_NAMES = Object.keys(MASTER_LISTS)

const findMasterList = async (listName, customerId) => {
    const { table, columns, where, orderBy } = MASTER_LISTS[listName]
    return db
        .select(columns)
        .from(table)
        .where(where(customerId))
        .orderBy(...orderBy)
}

const findCustomer = async (customerId) => {
    const [customer] = await db
        .select({ status: wlCustomers.status, appId: wlCustomers.appId, deviceId: wlCustomers.deviceId })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)

    return customer || null
}

module.exports = { MASTER_LIST_NAMES, findMasterList, findCustomer }
