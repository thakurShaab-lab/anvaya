const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { IMAGE_DIRS, resolveImages, projectData } = require('./home.controller')
const { SOUTH_INDIA_STATES, eligibilityProblem } = require('./application.controller')
const applicationModel = require('../../models/talent/application.model')
const { listTalentCategories } = require('../../models/talent/category.model')
const opportunityModel = require('../../models/talent/opportunity.model')

const { id, integer, optionalText, choice, withDefault, baseFields } = fields
const optional = (schema) => z.preprocess((value) => (value === '' || value === null ? undefined : value), schema.optional())

// '1' / 'true' -> true; '0' / 'false' / missing -> false
const checkbox = (label) => z.preprocess(
    (value) => {
        const text = String(value ?? '').trim().toLowerCase()
        if (text === '' || text === '0' || text === 'false') return false
        if (text === '1' || text === 'true') return true
        return value
    },
    z.boolean({ error: `${label} must be 1 or 0` })
)

const PROJECT_TYPES = ['in_person', 'online', 'hybrid']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "2026-11" -> "Nov 2026"
const monthLabel = (month) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

// Explore Opportunities: search, category chips, Filters sheet, sort and paging (all optional)
const listSchema = z.strictObject({
    ...baseFields,
    search: optionalText('Search', 100),
    category_id: optional(id('Category ID')),
    state: optionalText('Location', 100),
    project_type: withDefault('any', choice('Project type', ['any', ...PROJECT_TYPES])),
    audition_month: optional(z.string().trim()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Audition date must be a month like 2026-11')),
    deadline_days: optional(integer('Application deadline', 1, 365)),
    min_age: optional(integer('Minimum age', 1, 100)),
    max_age: optional(integer('Maximum age', 1, 100)),
    eligible_only: checkbox("I'm eligible"),
    free_only: checkbox('Free only'),
    organization: optionalText('Organization', 100),
    sort: withDefault('popularity', choice('Sort', ['popularity', 'newest'])),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
}).refine((data) => !data.min_age || !data.max_age || data.min_age <= data.max_age, {
    path: ['max_age'], message: 'Maximum age cannot be less than the minimum age',
})

const detailsSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
})

const saveSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
    // 1 = save (bookmark), 0 = remove from saved
    is_saved: z.preprocess(
        (value) => (value === undefined || value === '' ? undefined : String(value).trim().toLowerCase()),
        z.enum(['1', '0', 'true', 'false'], { error: (issue) => (issue.input === undefined ? 'Is saved is required' : 'Is saved must be 1 or 0') })
            .transform((value) => value === '1' || value === 'true')
    ),
})

const savedListSchema = z.strictObject({
    ...baseFields,
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
})

// Link the app shares (Share button); the web page / app link at this address opens the project
const shareUrl = (projectId) => `${env.shareBaseUrl}/project/${projectId}`

// The logged-in talent; sends the error and returns null when the account cannot use these screens
const findTalent = async (req, res, data) => {
    if (req.tokenCustomerId !== data.customer_id) {
        sendError(res, 403, 'You are not logged in to this account', 'customer_id')
        return null
    }
    const talent = await applicationModel.findTalent(data.customer_id)
    let problem = null
    if (!talent) problem = [404, 'Account not found', 'customer_id']
    else if (talent.customerType !== '1') problem = [403, 'Opportunities are only for talent / artist accounts', 'customer_id']
    else if (talent.status !== '1') problem = [403, 'Your account is inactive. Please contact support.', 'customer_id']
    else if (talent.appId !== data.app_id || talent.deviceId !== data.device_id) {
        problem = [403, 'This app / device is not registered for this account', 'device_id']
    }
    if (problem) {
        sendError(res, ...problem)
        return null
    }
    return { ...talent, customerId: data.customer_id }
}

// "2026-11" -> { from: '2026-11-01', to: '2026-12-01' }
const monthRange = (month) => {
    if (!month) return null
    const [year, monthNumber] = month.split('-').map(Number)
    const next = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, '0')}`
    return { from: `${month}-01`, to: `${next}-01` }
}

// POST /opportunity/list: open projects of all organizations for the logged-in talent (customer type 1)
const listOpportunities = async (req, res) => {
    const result = listSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const talent = await findTalent(req, res, data)
        if (!talent) return

        const filters = {
            search: data.search,
            categoryId: data.category_id,
            state: data.state,
            projectType: data.project_type === 'any' ? null : data.project_type,
            auditionMonth: monthRange(data.audition_month),
            deadlineDays: data.deadline_days,
            minAge: data.min_age,
            maxAge: data.max_age,
            eligibleOnly: data.eligible_only,
            freeOnly: data.free_only,
            organization: data.organization,
        }
        const inSouthIndia = SOUTH_INDIA_STATES.includes(String(talent.state || '').trim().toLowerCase())

        const [{ rows, total }, options, categories] = await Promise.all([
            opportunityModel.listOpportunities(talent, inSouthIndia, filters, {
                sort: data.sort,
                limit: data.limit,
                offset: (data.page - 1) * data.limit,
            }),
            opportunityModel.findFilterOptions(),
            listTalentCategories(),
        ])

        const image = await resolveImages(req, rows.flatMap((project) => [
            [IMAGE_DIRS.project, project.coverImage],
            [IMAGE_DIRS.customer, project.organizationLogo],
        ]))

        // Badge on the filter button: filters chosen in the Filters sheet (not search, chips or sort)
        const appliedFilters = [data.state, filters.projectType, data.audition_month, data.deadline_days,
        data.min_age || data.max_age, data.eligible_only, data.free_only, data.organization].filter(Boolean).length

        return res.status(200).json({
            success: true,
            message: total ? 'Opportunities fetched successfully' : 'No opportunities found',
            data: {
                total,
                page: data.page,
                limit: data.limit,
                total_pages: Math.ceil(total / data.limit),
                applied_filters_count: appliedFilters,
                opportunities: rows.map((project) => ({
                    ...projectData(image)(project),
                    min_age: project.minAge,
                    max_age: project.maxAge,
                    gender: project.gender,
                    is_eligible: project.isEligible,
                    // "Paid · ₹25,000" badge: what the selected talent is paid
                    talent_payment: talentPayment(project.talentPayment),
                    // No featured data yet
                    is_featured: false,
                    is_saved: project.isSaved,
                    share_url: shareUrl(project.projectId),
                })),
                filter_options: {
                    categories: categories.map((category) => ({ category_id: category.categoryId, category_name: category.categoryName })),
                    states: options.states,
                    project_types: [
                        { value: 'any', label: 'Any' },
                        { value: 'in_person', label: 'In person' },
                        { value: 'online', label: 'Online' },
                        { value: 'hybrid', label: 'Hybrid' },
                    ],
                    audition_months: options.auditionMonths.map((month) => ({ value: month, label: monthLabel(month) })),
                    deadline_days: [
                        { value: '7', label: 'Next 7 days' },
                        { value: '14', label: 'Next 14 days' },
                        { value: '30', label: 'Next 30 days' },
                    ],
                    sort: [
                        { value: 'popularity', label: 'Popularity' },
                        { value: 'newest', label: 'Newest Opportunities' },
                    ],
                },
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Opportunity list')
    }
}

// What the selected talent is paid; NULL / 0 = unpaid
const talentPayment = (amount) => ({ is_paid: Number(amount) > 0, amount: Number(amount) || 0 })

// Rules are saved as one text; each line is one rule ("1. Judges' decision is final." -> "Judges' decision is final.")
const ruleList = (rules) => String(rules || '').split(/\r?\n/)
    .map((line) => line.replace(/^\s*(\d+[.)]|[-*\u2022])\s*/, '').trim())
    .filter(Boolean)

const GENDER_TEXT = { female: 'Female applicants only', male: 'Male applicants only', other: 'Other gender applicants only' }

// "Eligibility Criteria" lines
const eligibilityLines = (project) => [
    project.minAge !== null && project.maxAge !== null ? `Age ${project.minAge}–${project.maxAge} years` : null,
    GENDER_TEXT[project.gender] || null,
    project.minExperienceYears > 0
        ? `Minimum ${project.minExperienceYears} year${project.minExperienceYears === 1 ? '' : 's'} of experience`
        : null,
    project.restrictToSouthIndia === '1' ? 'Only for applicants from Tamil Nadu, Kerala, Karnataka, Andhra Pradesh and Telangana' : null,
    project.skills.length ? `Skills: ${project.skills.map((skill) => skill.skillName).join(', ')}` : null,
    // The organization's own lines (one per line)
    ...ruleList(project.otherCriteria),
].filter(Boolean)

// POST /opportunity/details: Project Details screen for the logged-in talent (published or closed projects)
const getOpportunityDetails = async (req, res) => {
    const result = detailsSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const talent = await findTalent(req, res, data)
        if (!talent) return

        const project = await opportunityModel.findOpportunity(data.project_id, talent.customerId)
        if (!project) return sendError(res, 404, 'Project not found', 'project_id')

        const image = await resolveImages(req, [
            [IMAGE_DIRS.project, project.coverImage],
            [IMAGE_DIRS.customer, project.organizationLogo],
        ])
        const problem = eligibilityProblem(talent, { ...project, skillIds: project.skills.map((skill) => skill.skillId) })

        return res.status(200).json({
            success: true,
            message: 'Project details fetched successfully',
            detail: {
                project_id: project.projectId,
                project_name: project.projectName,
                cover_image: image(IMAGE_DIRS.project, project.coverImage),
                category_id: project.categoryId,
                category_name: project.categoryName,
                status: project.status,
                is_open: project.isOpen,
                is_paid: project.isPaid === '1',
                application_fee: Number(project.applicationFee),
                organization: {
                    customer_id: project.organizationId,
                    name: project.organizationName,
                    initials: project.organizationName
                        ? project.organizationName.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join('')
                        : '',
                    logo: image(IMAGE_DIRS.customer, project.organizationLogo),
                    is_verified: project.organizationVerificationStatus === 'verified',
                },
                location: {
                    location_type: project.locationType,
                    city: project.city,
                    state: project.state,
                    venue: project.venue,
                },
                start_date: project.startDate,
                end_date: project.endDate,
                application_deadline: project.applicationDeadline,
                days_left: project.isOpen ? Math.max(project.daysLeft, 0) : 0,
                applicants_count: project.applicantsCount,
                // "Openings: 12 dancers · 318 applied"
                openings: {
                    count: project.openings,
                    role: project.openingsRole,
                    text: project.openings ? `${project.openings}${project.openingsRole ? ` ${project.openingsRole}` : ''}` : null,
                },
                // "Paid · ₹25,000" badge
                talent_payment: talentPayment(project.talentPayment),
                // About Project
                description: project.description,
                // Eligibility Criteria
                eligibility: {
                    criteria: eligibilityLines(project),
                    min_age: project.minAge,
                    max_age: project.maxAge,
                    gender: project.gender,
                    min_experience_years: project.minExperienceYears,
                    restrict_to_south_india: project.restrictToSouthIndia === '1',
                    other_criteria: ruleList(project.otherCriteria),
                    skills: project.skills.map((skill) => ({ skill_id: skill.skillId, skill_name: skill.skillName })),
                    is_eligible: !problem,
                    // Why the talent cannot apply (empty when eligible)
                    message: problem,
                },
                // Audition Details
                audition: {
                    first_audition_date: project.auditionDate,
                    rounds: project.rounds.map((round) => ({
                        round_number: round.roundNumber,
                        round_name: round.roundName,
                        mode: round.mode,
                        round_date: round.roundDate,
                        city: round.city,
                        venue: round.venue,
                        duration_minutes: round.durationMinutes,
                    })),
                },
                // Rules & Guidelines
                rules: ruleList(project.rules),
                // Required Documents
                required_documents: {
                    count: project.documents.length,
                    items: project.documents.map((document) => ({
                        id: document.id,
                        document_name: document.documentName,
                        requirement: document.requirement,
                    })),
                },
                // Fees
                fees: {
                    is_paid: project.isPaid === '1',
                    application_fee: Number(project.applicationFee),
                    refund_if_rejected: project.refundIfRejected === '1',
                },
                has_applied: project.hasApplied,
                can_apply: project.isOpen && !project.hasApplied && !problem,
                is_saved: project.isSaved,
                share_url: shareUrl(project.projectId),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Project details')
    }
}

// POST /opportunity/save: bookmark (is_saved = 1) or remove (is_saved = 0) a project
const saveOpportunity = async (req, res) => {
    const result = saveSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const talent = await findTalent(req, res, data)
        if (!talent) return

        const project = await opportunityModel.findOpportunity(data.project_id, talent.customerId)
        if (!project) return sendError(res, 404, 'Project not found', 'project_id')

        await opportunityModel.setSaved(talent.customerId, project.projectId, data.is_saved)
        logger.info(data.is_saved ? 'Project saved' : 'Project removed from saved', { customerId: talent.customerId, projectId: project.projectId })

        return res.status(200).json({
            success: true,
            message: data.is_saved ? 'Project saved' : 'Project removed from saved',
            data: {
                project_id: project.projectId,
                project_name: project.projectName,
                is_saved: data.is_saved,
                share_url: shareUrl(project.projectId),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Save project')
    }
}

// POST /opportunity/saved: the Saved screen (Remove / Undo use POST /opportunity/save, Apply uses POST /project/apply)
const listSavedOpportunities = async (req, res) => {
    const result = savedListSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const talent = await findTalent(req, res, data)
        if (!talent) return

        const inSouthIndia = SOUTH_INDIA_STATES.includes(String(talent.state || '').trim().toLowerCase())
        const { rows, total } = await opportunityModel.listSaved(talent, inSouthIndia, {
            limit: data.limit,
            offset: (data.page - 1) * data.limit,
        })

        const image = await resolveImages(req, rows.flatMap((project) => [
            [IMAGE_DIRS.project, project.coverImage],
            [IMAGE_DIRS.customer, project.organizationLogo],
        ]))

        return res.status(200).json({
            success: true,
            message: total ? 'Saved opportunities fetched successfully' : 'No saved opportunities',
            data: {
                // "3 items"
                total,
                page: data.page,
                limit: data.limit,
                total_pages: Math.ceil(total / data.limit),
                opportunities: rows.map((project) => ({
                    ...projectData(image)(project),
                    // Closed or past the deadline: still listed, but cannot be applied to
                    is_open: project.isOpen,
                    days_left: project.isOpen ? Math.max(project.daysLeft, 0) : 0,
                    is_eligible: project.isEligible,
                    can_apply: project.isOpen && !project.hasApplied && project.isEligible,
                    talent_payment: talentPayment(project.talentPayment),
                    is_saved: true,
                    saved_at: project.savedAt,
                    share_url: shareUrl(project.projectId),
                })),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Saved opportunities')
    }
}

module.exports = { listOpportunities, getOpportunityDetails, saveOpportunity, listSavedOpportunities, findTalent }
