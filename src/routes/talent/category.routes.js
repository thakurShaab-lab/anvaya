const express = require('express')
const { parseFormData } = require('../../middleware/formData')
const { requireValidDevice } = require('../../middleware/validateDevice')
const { listTalentCategories, listTalentSkills } = require('../../controllers/talent/category.controller')

const router = express.Router()

router.post('/talent-categories', parseFormData, requireValidDevice, listTalentCategories)
router.post('/talent-skills', parseFormData, requireValidDevice, listTalentSkills)

module.exports = router
