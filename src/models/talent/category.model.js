const { and, asc, eq, inArray } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlTalentCategories } = require('../../schema/wl-talent-categories')
const { wlTalentSkills } = require('../../schema/wl-talent-skills')

const listTalentCategories = async () => {
    return db
        .select({
            categoryId: wlTalentCategories.categoryId,
            categoryName: wlTalentCategories.categoryName,
            categoryIcon: wlTalentCategories.categoryIcon,
        })
        .from(wlTalentCategories)
        .where(eq(wlTalentCategories.status, '1'))
        .orderBy(asc(wlTalentCategories.sortOrder), asc(wlTalentCategories.categoryName))
}

const listTalentSkills = async (categoryIds = []) => {
    return db
        .select({
            skillId: wlTalentSkills.skillId,
            skillName: wlTalentSkills.skillName,
            categoryId: wlTalentSkills.categoryId,
            categoryName: wlTalentCategories.categoryName,
        })
        .from(wlTalentSkills)
        .innerJoin(wlTalentCategories, eq(wlTalentCategories.categoryId, wlTalentSkills.categoryId))
        .where(and(
            eq(wlTalentSkills.status, '1'),
            eq(wlTalentCategories.status, '1'),
            categoryIds.length ? inArray(wlTalentSkills.categoryId, categoryIds) : undefined,
        ))
        .orderBy(asc(wlTalentCategories.sortOrder), asc(wlTalentSkills.sortOrder), asc(wlTalentSkills.skillName))
}

module.exports = { listTalentCategories, listTalentSkills }
