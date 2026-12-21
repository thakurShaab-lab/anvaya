const { z } = require('zod')
const logger = require('../../utils/logger')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const categoryModel = require('../../models/talent/category.model')
const { appId, deviceId, idList } = require('./register.validation')

const talentCategoryListSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
})

const talentSkillListSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    category_id: idList('Category ID'),
})

const TALENT_CATEGORY_ICON_DIR = 'talent_categories'

const sendBadRequest = (res, error) => {
    const issue = error.issues[0]
    const field = issue.path.length ? issue.path.join('.') : null
    return res.status(400).json({
        success: false,
        message: field ? withFieldName(fieldLabel(issue.path), issue.message) : issue.message,
        field,
    })
}

const handleServerError = (res, error, action) => {
    const dbError = error.cause || error
    logger.error(`${action} failed`, { code: dbError.code, message: dbError.message })

    const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
    return res.status(dbUnavailable ? 503 : 500).json({
        success: false,
        message: dbUnavailable
            ? 'Service is temporarily unavailable. Please try again shortly.'
            : 'Something went wrong. Please try again later.',
        field: null,
    })
}

const listTalentCategories = async (req, res) => {
    const result = talentCategoryListSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const categories = await categoryModel.listTalentCategories()
        return res.status(200).json({
            success: true,
            message: 'Talent categories fetched successfully',
            data: await Promise.all(categories.map(async (category) => ({
                category_id: category.categoryId,
                category_name: category.categoryName,
                category_icon: category.categoryIcon || null,
                category_icon_url: await resolveImageUrl(req, TALENT_CATEGORY_ICON_DIR, category.categoryIcon),
            }))),
        })
    } catch (error) {
        return handleServerError(res, error, 'Talent category list')
    }
}

const listTalentSkills = async (req, res) => {
    const result = talentSkillListSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const skills = await categoryModel.listTalentSkills(result.data.category_id ?? [])
        return res.status(200).json({
            success: true,
            message: 'Talent skills fetched successfully',
            data: skills.map((skill) => ({
                skill_id: skill.skillId,
                skill_name: skill.skillName,
                category_id: skill.categoryId,
                category_name: skill.categoryName,
            })),
        })
    } catch (error) {
        return handleServerError(res, error, 'Talent skill list')
    }
}

module.exports = { listTalentCategories, listTalentSkills }
