const path = require('path')
const sharp = require('sharp')
const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { appId, deviceId, cleanText } = require('../talent/register.validation')
const { detectImageType, writeFile, removeFiles } = require('../../utils/organizationFiles')
const projectModel = require('../../models/organization/project.model')

const COVER_IMAGE_DIR = 'projects'
const COVER_MIN_WIDTH = 1200
const COVER_MAX_MB = 10
const EXPERIENCE_YEARS = [0, 1, 3, 5]

// ---------- Field schemas (FormData sends strings; JSON bodies may send numbers, booleans and arrays) ----------

const blankToUndefined = (value) => (value === '' || value === null ? undefined : value)
const numberToString = (value) => (typeof value === 'number' ? String(value) : value)

const id = (label) => z.preprocess(
    numberToString,
    z.string({ error: `${label} is required` }).trim().regex(/^[1-9]\d{0,9}$/, `Enter a valid ${label.toLowerCase()}`).transform(Number)
)

const integer = (label, min, max) => z.preprocess(
    numberToString,
    z.string({ error: `${label} is required` }).trim()
        .regex(/^\d{1,6}$/, `${label} must be a whole number`)
        .transform(Number)
        .pipe(z.number().min(min, `${label} must be at least ${min}`).max(max, `${label} must be ${max} or less`))
)

const text = (label, min, max) => z.string({ error: `${label} is required` })
    .transform(cleanText)
    .pipe(z.string()
        .min(min, min === 1 ? `${label} is required` : `${label} must be at least ${min} characters`)
        .max(max, `${label} must be ${max} characters or less`))

// Optional text: empty or missing -> null
const optionalText = (label, max) => z.preprocess(
    blankToUndefined,
    z.string().transform((value) => cleanText(value) || null)
        .pipe(z.string().max(max, `${label} must be ${max} characters or less`).nullable())
        .optional()
        .transform((value) => value ?? null)
)

// '1' / '0', true / false -> '1' / '0'; missing -> '0'
const flag = (label) => z.preprocess(
    (value) => {
        if (value === undefined || value === '') return '0'
        if (value === true || value === 'true' || value === 1) return '1'
        if (value === false || value === 'false' || value === 0) return '0'
        return value
    },
    z.enum(['0', '1'], { error: `${label} must be 1 (yes) or 0 (no)` })
)

const choice = (label, values) => z.enum(values, {
    error: (issue) => (issue.input === undefined || issue.input === ''
        ? `${label} is required`
        : `${label} must be one of: ${values.join(', ')}`),
})

const isRealDate = (value) => {
    const [year, month, day] = value.split('-').map(Number)
    const date = new Date(Date.UTC(year, month - 1, day))
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

// 'YYYY-MM-DD'
const dateField = (label) => z.string({ error: `${label} is required` }).trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must be in YYYY-MM-DD format`)
    .refine(isRealDate, `Enter a valid ${label.toLowerCase()}`)

// 'YYYY-MM-DD HH:mm' (or with seconds / a T) -> 'YYYY-MM-DD HH:mm:ss'
const dateTimeField = (label) => z.string({ error: `${label} is required` }).trim()
    .regex(/^\d{4}-\d{2}-\d{2}[ T]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, `${label} must be in YYYY-MM-DD HH:mm format`)
    .refine((value) => isRealDate(value.slice(0, 10)), `Enter a valid ${label.toLowerCase()}`)
    .transform((value) => `${value.slice(0, 10)} ${value.slice(11, 16)}:${value.slice(17, 19) || '00'}`)

// A JSON array; FormData sends it as a JSON string
const jsonArray = (label, item, max) => z.preprocess(
    (value) => {
        if (value === undefined || value === '') return []
        if (typeof value !== 'string') return value
        try {
            return JSON.parse(value)
        } catch {
            return value
        }
    },
    z.array(item, { error: `${label} must be a JSON array` }).max(max, `Add up to ${max} ${label.toLowerCase()}`)
)

// IDs as "1,3" (FormData), a JSON array "[1,3]" / [1, 3], or one key per value (skill_ids[0])
const idList = (label, max) => z.preprocess(
    (value) => (typeof value === 'string' && !value.trim().startsWith('[')
        ? value.split(',').map((part) => part.trim()).filter(Boolean)
        : value),
    jsonArray(label, id(`${label.replace(/s$/, '')} ID`), max)
)

const baseFields = {
    app_id: appId,
    device_id: deviceId,
    customer_id: id('Customer ID'),
}

const projectId = id('Project ID')

// ---------- Step schemas ----------

// Step 1: Basic Information (the cover image is a file). No project_id -> a new draft is created.
const basicInfoSchema = z.strictObject({
    ...baseFields,
    project_id: z.preprocess(blankToUndefined, projectId.optional()),
    project_name: text('Project name', 3, 150),
    category_id: id('Category ID'),
    description: optionalText('Description', 2000),
    // "Openings: 12 dancers" (optional)
    openings: z.preprocess(blankToUndefined, integer('Openings', 1, 10000).optional()).transform((value) => value ?? null),
    openings_role: optionalText('Openings role', 50),
})

// Step 2: Location & Date
const locationSchema = z.strictObject({
    ...baseFields,
    project_id: projectId,
    location_type: choice('Location type', ['in_person', 'online', 'hybrid']),
    city: optionalText('City', 100),
    state: optionalText('State', 100),
    venue: optionalText('Venue', 255),
    start_date: dateField('Project start date'),
    end_date: dateField('Project end date'),
    application_deadline: dateTimeField('Application deadline'),
}).superRefine((data, ctx) => {
    if (data.location_type !== 'online') {
        for (const [field, label] of [['city', 'City'], ['state', 'State'], ['venue', 'Venue']]) {
            if (!data[field]) ctx.addIssue({ code: 'custom', path: [field], message: `${label} is required for in person and hybrid projects` })
        }
    }
    if (data.end_date < data.start_date) {
        ctx.addIssue({ code: 'custom', path: ['end_date'], message: 'Project end date cannot be before the start date' })
    }
    if (data.application_deadline.slice(0, 10) > data.start_date) {
        ctx.addIssue({ code: 'custom', path: ['application_deadline'], message: 'Application deadline must be on or before the project start date' })
    }
})

// Step 3: Eligibility
const eligibilitySchema = z.strictObject({
    ...baseFields,
    project_id: projectId,
    min_age: integer('Minimum age', 1, 100),
    max_age: integer('Maximum age', 1, 100),
    gender: z.preprocess((value) => (value === undefined || value === '' ? 'any' : value), choice('Gender', ['any', 'female', 'male', 'other'])),
    min_experience_years: z.preprocess(
        (value) => (value === undefined || value === '' ? '0' : numberToString(value)),
        z.enum(EXPERIENCE_YEARS.map(String), { error: `Minimum experience must be one of: ${EXPERIENCE_YEARS.join(', ')} (years)` }).transform(Number)
    ),
    skill_ids: idList('Skills', 20)
        .refine((ids) => new Set(ids).size === ids.length, 'The same skill is selected more than once'),
    restrict_to_south_india: flag('Restrict to South India'),
    // Extra eligibility lines, one per line (e.g. "Available for rehearsals 1-9 Jan"), optional
    other_criteria: optionalText('Other criteria', 1000),
}).refine((data) => data.min_age <= data.max_age, { path: ['max_age'], message: 'Maximum age cannot be less than the minimum age' })

// Step 4: Audition Rounds
const roundSchema = z.strictObject({
    round_name: text('Round name', 2, 100),
    mode: choice('Round mode', ['online', 'in_person']),
    round_date: dateField('Round date'),
    city: optionalText('City', 100),
    venue: optionalText('Venue', 255),
    duration_minutes: integer('Duration (minutes)', 1, 600),
    slots: z.preprocess(blankToUndefined, integer('Slots', 1, 10000).optional()),
    judges: integer('Judges', 1, 50),
}).superRefine((round, ctx) => {
    if (round.mode === 'in_person') {
        if (!round.city) ctx.addIssue({ code: 'custom', path: ['city'], message: 'City is required for an in person round' })
        if (!round.slots) ctx.addIssue({ code: 'custom', path: ['slots'], message: 'Slots are required for an in person round' })
    }
})

const roundsSchema = z.strictObject({
    ...baseFields,
    project_id: projectId,
    rounds: jsonArray('Rounds', roundSchema, 10).refine((rounds) => rounds.length > 0, 'Add at least one audition round'),
    scoring_criteria: jsonArray('Scoring criteria', text('Scoring criterion', 1, 50), 10)
        .refine((items) => items.length > 0, 'Add at least one scoring criterion')
        .refine((items) => new Set(items.map((item) => item.toLowerCase())).size === items.length, 'The same scoring criterion is added more than once'),
})

// Step 5: Rules & Documents
const documentSchema = z.strictObject({
    document_name: text('Document name', 2, 100),
    requirement: choice('Requirement', ['required', 'optional', 'under_18']),
})

const rulesSchema = z.strictObject({
    ...baseFields,
    project_id: projectId,
    rules: text('Rules & guidelines', 1, 5000),
    documents: jsonArray('Documents', documentSchema, 15)
        .refine((documents) => new Set(documents.map((item) => item.document_name.toLowerCase())).size === documents.length,
            'The same document is added more than once'),
})

// Step 6: Application Fee
const feeSchema = z.strictObject({
    ...baseFields,
    project_id: projectId,
    is_paid: z.preprocess(
        (value) => ({ true: '1', false: '0', 1: '1', 0: '0' })[String(value)] ?? (value === '' ? undefined : value),
        z.enum(['0', '1'], { error: (issue) => (issue.input === undefined ? 'Select Free (0) or Paid (1)' : 'Paid must be 1 (paid) or 0 (free)') })
    ),
    application_fee: z.preprocess(
        (value) => numberToString(blankToUndefined(value)),
        z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/, 'Enter a valid fee per applicant (up to 2 decimals)').transform(Number).optional()
    ),
    refund_if_rejected: flag('Refund if application rejected'),
    // What the selected talent is paid ("Paid · ₹25,000"); empty / 0 = unpaid (optional)
    talent_payment: z.preprocess(
        (value) => numberToString(blankToUndefined(value)),
        z.string().trim().regex(/^\d{1,8}(\.\d{1,2})?$/, 'Enter a valid talent payment (up to 2 decimals)').transform(Number).optional()
    ),
}).superRefine((data, ctx) => {
    if (data.is_paid === '1' && !(data.application_fee >= 1 && data.application_fee <= 100000)) {
        ctx.addIssue({ code: 'custom', path: ['application_fee'], message: 'Fee per applicant must be between 1 and 100000 for a paid project' })
    }
})

const projectSchema = z.strictObject({ ...baseFields, project_id: projectId })

// Projects list: tab, name search and paging (all optional)
const withDefault = (fallback, schema) => z.preprocess((value) => (value === undefined || value === '' ? fallback : value), schema)

const listSchema = z.strictObject({
    ...baseFields,
    tab: withDefault('active', z.enum(['active', 'draft', 'completed'], { error: 'Tab must be active, draft or completed' })),
    search: optionalText('Search', 100),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
})

// ---------- Responses ----------

const sendError = (res, status, message, field = null) => res.status(status).json({ success: false, message, field })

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
    if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
    return sendError(res, 500, 'Something went wrong. Please try again later.')
}

// Logged-in, active organization (customer type 2) only, from its own app / device.
// Sends the error and returns null when not allowed.
const findOrganization = async (req, res, data) => {
    if (req.tokenCustomerId !== data.customer_id) {
        sendError(res, 403, 'You are not logged in to this account', 'customer_id')
        return null
    }
    const customer = await projectModel.findCustomer(data.customer_id)
    if (!customer) {
        sendError(res, 404, 'Account not found', 'customer_id')
        return null
    }
    if (customer.customerType !== '2') {
        sendError(res, 403, 'This is only for organization accounts', 'customer_id')
        return null
    }
    if (customer.status !== '1') {
        sendError(res, 403, 'Your account is inactive. Please contact support.', 'customer_id')
        return null
    }
    if (customer.appId !== data.app_id || customer.deviceId !== data.device_id) {
        sendError(res, 403, 'This app / device is not registered for this account', 'device_id')
        return null
    }
    return customer
}

// The organization's project, if it can still be edited: a draft, or a published project whose audition date
// (first audition round) has not passed. Sends the error and returns null otherwise.
const findEditableProject = async (res, data) => {
    const project = await projectModel.findProject(data.project_id, data.customer_id)
    if (!project) {
        sendError(res, 404, 'Project not found', 'project_id')
        return null
    }
    if (!projectModel.isEditable(project)) {
        notEditable(res, project)
        return null
    }
    return project
}

const notEditable = (res, project) => sendError(res, 409, project?.status === 'published'
    ? 'This project can no longer be edited because the audition date has passed'
    : 'This project can no longer be edited', 'project_id')

// "Ready to publish" list: which steps are complete
const checklist = (project) => ({
    basic_information: Boolean(project.coverImage && project.projectName && project.categoryId && project.description),
    location_date: Boolean(project.locationType && project.startDate && project.endDate && project.applicationDeadline
        && (project.locationType === 'online' || (project.city && project.state && project.venue))),
    eligibility: project.minAge !== null && project.maxAge !== null,
    audition_rounds: project.rounds.length > 0 && (project.scoringCriteria || []).length > 0,
    rules_guidelines: Boolean(project.rules),
    application_fee: project.isPaid !== null,
})

const STEP_NAMES = {
    basic_information: 'Basic Information',
    location_date: 'Location & Date',
    eligibility: 'Eligibility',
    audition_rounds: 'Audition Rounds',
    rules_guidelines: 'Rules & Documents',
    application_fee: 'Application Fee',
}

const projectData = async (req, project) => {
    const steps = checklist(project)
    return {
        project_id: project.projectId,
        status: project.status,
        // Drafts, and published projects until the audition date (first audition round) has passed
        can_edit: projectModel.isEditable(project),
        first_audition_date: project.firstAuditionDate,
        basic_info: {
            cover_image: await resolveImageUrl(req, COVER_IMAGE_DIR, project.coverImage),
            project_name: project.projectName,
            category_id: project.categoryId,
            category_name: project.categoryName,
            description: project.description,
            openings: project.openings,
            openings_role: project.openingsRole,
        },
        location: {
            location_type: project.locationType,
            city: project.city,
            state: project.state,
            venue: project.venue,
            start_date: project.startDate,
            end_date: project.endDate,
            application_deadline: project.applicationDeadline,
        },
        eligibility: {
            min_age: project.minAge,
            max_age: project.maxAge,
            gender: project.gender,
            min_experience_years: project.minExperienceYears,
            skills: project.skills.map((skill) => ({ skill_id: skill.skillId, skill_name: skill.skillName })),
            restrict_to_south_india: project.restrictToSouthIndia === '1',
            other_criteria: project.otherCriteria,
        },
        audition: {
            rounds: project.rounds.map((round) => ({
                round_id: round.roundId,
                round_number: round.roundNumber,
                round_name: round.roundName,
                mode: round.mode,
                round_date: round.roundDate,
                city: round.city,
                venue: round.venue,
                duration_minutes: round.durationMinutes,
                slots: round.slots,
                judges: round.judges,
            })),
            scoring_criteria: project.scoringCriteria || [],
        },
        rules: {
            rules: project.rules,
            documents: project.documents.map((document) => ({
                id: document.id,
                document_name: document.documentName,
                requirement: document.requirement,
            })),
        },
        fee: {
            is_paid: project.isPaid === null ? null : project.isPaid === '1',
            application_fee: Number(project.applicationFee),
            refund_if_rejected: project.refundIfRejected === '1',
            talent_payment: project.talentPayment === null ? null : Number(project.talentPayment),
        },
        checklist: { ...steps, rounds_count: project.rounds.length },
        is_ready_to_publish: Object.values(steps).every(Boolean),
        published_at: project.publishedAt,
        created_at: project.createdAt,
        updated_at: project.updatedAt,
    }
}

const sendProject = async (req, res, status, message, customerId, projectIdValue) => {
    const project = await projectModel.findProjectDetails(projectIdValue, customerId)
    return res.status(status).json({ success: true, message, data: await projectData(req, project) })
}

// ---------- Cover image ----------

// { extension } or { error }
const checkCoverImage = async (file) => {
    const extension = detectImageType(file.buffer)
    if (!extension) return { error: 'Cover image must be a valid PNG, JPG or WEBP image' }

    const { width, height } = await sharp(file.buffer).metadata().catch(() => ({}))
    if (!width || !height) return { error: 'Cover image must be a valid PNG, JPG or WEBP image' }
    // if (width < COVER_MIN_WIDTH) return { error: `Cover image must be at least ${COVER_MIN_WIDTH}px wide` }
    // 16:9, allowing 5% for rounding / cropping
    // if (Math.abs(width / height - 16 / 9) > (16 / 9) * 0.05) return { error: 'Cover image must be 16:9 (for example 1920x1080)' }

    return { extension }
}

// ---------- Handlers ----------

// Runs the common checks for steps 2-6; returns the parsed data or null (the error is already sent)
const parseDraftRequest = async (req, res, schema) => {
    const result = schema.safeParse(req.body ?? {})
    if (!result.success) {
        sendBadRequest(res, result.error)
        return null
    }
    if (!(await findOrganization(req, res, result.data))) return null
    const project = await findEditableProject(res, result.data)
    if (!project) return null
    return { data: result.data, project }
}

// The project stopped being editable between the check and the save (e.g. the audition date passed)
const editingClosed = (res) => notEditable(res, null)

// POST /project/basic-info: step 1. Without project_id a new draft is created ("Save draft" too).
// Steps 1-6 also update a published project until its audition date has passed.
const saveBasicInfo = async (req, res) => {
    const result = basicInfoSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    let savedPath = null

    try {
        let cover = null
        if (req.file) {
            cover = await checkCoverImage(req.file)
            if (cover.error) return sendError(res, 400, cover.error, 'cover_image')
        }

        if (!(await findOrganization(req, res, data))) return

        let project = null
        if (data.project_id) {
            project = await findEditableProject(res, data)
            if (!project) return
            // A published project must stay complete
            if (project.status === 'published' && !data.description) {
                return sendError(res, 400, 'Description is required for a published project', 'description')
            }
        }

        if (!(await projectModel.findActiveCategory(data.category_id))) {
            return sendError(res, 400, 'Selected category is not available', 'category_id')
        }

        const values = {
            projectName: data.project_name,
            categoryId: data.category_id,
            description: data.description,
            openings: data.openings,
            openingsRole: data.openings ? data.openings_role : null,
        }
        if (cover) {
            const saved = await writeFile(COVER_IMAGE_DIR, req.file.buffer, cover.extension)
            savedPath = saved.filePath
            values.coverImage = saved.filename
        }

        let savedProjectId = data.project_id
        if (project) {
            if (!(await projectModel.updateProject(savedProjectId, data.customer_id, values))) {
                await removeFiles([savedPath].filter(Boolean))
                return editingClosed(res)
            }
            // The replaced cover image is no longer used
            if (cover && project.coverImage) await removeFiles([path.join(env.uploadDir, COVER_IMAGE_DIR, project.coverImage)])
        } else {
            savedProjectId = await projectModel.createProject(data.customer_id, values)
            logger.info('Project draft created', { customerId: data.customer_id, projectId: savedProjectId })
        }

        return sendProject(req, res, project ? 200 : 201, project ? 'Project saved' : 'Project draft created', data.customer_id, savedProjectId)
    } catch (error) {
        await removeFiles([savedPath].filter(Boolean))
        return handleServerError(res, error, 'Project basic info')
    }
}

// POST /project/location: step 2
const saveLocation = async (req, res) => {
    try {
        const request = await parseDraftRequest(req, res, locationSchema)
        if (!request) return
        const { data, project } = request

        // A published project may keep its (possibly closed) deadline; a new deadline must be in the future
        const deadlineUnchanged = project.status === 'published' && data.application_deadline === project.applicationDeadline
        if (!deadlineUnchanged && !(await projectModel.isFuture(data.application_deadline))) {
            return sendError(res, 400, 'Application deadline must be in the future', 'application_deadline')
        }

        const online = data.location_type === 'online'
        const saved = await projectModel.updateProject(data.project_id, data.customer_id, {
            locationType: data.location_type,
            city: online ? null : data.city,
            state: online ? null : data.state,
            venue: online ? null : data.venue,
            startDate: data.start_date,
            endDate: data.end_date,
            applicationDeadline: data.application_deadline,
        })
        if (!saved) return editingClosed(res)

        return sendProject(req, res, 200, 'Location & date saved', data.customer_id, data.project_id)
    } catch (error) {
        return handleServerError(res, error, 'Project location')
    }
}

// POST /project/eligibility: step 3. Skills must be active skills of the project's category.
const saveEligibility = async (req, res) => {
    try {
        const request = await parseDraftRequest(req, res, eligibilitySchema)
        if (!request) return
        const { data, project } = request

        if (data.skill_ids.length) {
            const found = await projectModel.findActiveSkillIds(data.skill_ids, project.categoryId)
            const missing = data.skill_ids.find((skillId) => !found.includes(skillId))
            if (missing) return sendError(res, 400, `Skill ${missing} is not available for the selected category`, 'skill_ids')
        }

        const saved = await projectModel.saveProjectWithList(data.project_id, data.customer_id, {
            minAge: data.min_age,
            maxAge: data.max_age,
            gender: data.gender,
            minExperienceYears: data.min_experience_years,
            restrictToSouthIndia: data.restrict_to_south_india,
            otherCriteria: data.other_criteria,
        }, 'skills', data.skill_ids.map((skillId) => ({ skillId })))
        if (!saved) return editingClosed(res)

        return sendProject(req, res, 200, 'Eligibility saved', data.customer_id, data.project_id)
    } catch (error) {
        return handleServerError(res, error, 'Project eligibility')
    }
}

// POST /project/audition-rounds: step 4. The rounds sent replace the saved rounds.
const saveRounds = async (req, res) => {
    try {
        const request = await parseDraftRequest(req, res, roundsSchema)
        if (!request) return
        const { data } = request

        const rounds = data.rounds.map((round, index) => {
            const online = round.mode === 'online'
            return {
                roundNumber: index + 1,
                roundName: round.round_name,
                mode: round.mode,
                roundDate: round.round_date,
                city: online ? null : round.city,
                venue: online ? null : round.venue,
                durationMinutes: round.duration_minutes,
                slots: online ? null : round.slots,
                judges: round.judges,
            }
        })

        const saved = await projectModel.saveProjectWithList(data.project_id, data.customer_id, {
            scoringCriteria: data.scoring_criteria,
        }, 'rounds', rounds)
        if (!saved) return editingClosed(res)

        return sendProject(req, res, 200, 'Audition rounds saved', data.customer_id, data.project_id)
    } catch (error) {
        return handleServerError(res, error, 'Project audition rounds')
    }
}

// POST /project/rules-documents: step 5. The documents sent (the checked ones) replace the saved list.
const saveRules = async (req, res) => {
    try {
        const request = await parseDraftRequest(req, res, rulesSchema)
        if (!request) return
        const { data } = request

        const saved = await projectModel.saveProjectWithList(data.project_id, data.customer_id, {
            rules: data.rules,
        }, 'documents', data.documents.map((document, index) => ({
            documentName: document.document_name,
            requirement: document.requirement,
            sortOrder: index + 1,
        })))
        if (!saved) return editingClosed(res)

        return sendProject(req, res, 200, 'Rules & documents saved', data.customer_id, data.project_id)
    } catch (error) {
        return handleServerError(res, error, 'Project rules')
    }
}

// POST /project/fee: step 6. Free projects have no fee and no refund.
const saveFee = async (req, res) => {
    try {
        const request = await parseDraftRequest(req, res, feeSchema)
        if (!request) return
        const { data } = request

        const paid = data.is_paid === '1'
        const saved = await projectModel.updateProject(data.project_id, data.customer_id, {
            isPaid: data.is_paid,
            applicationFee: paid ? data.application_fee.toFixed(2) : '0.00',
            refundIfRejected: paid ? data.refund_if_rejected : '0',
            talentPayment: data.talent_payment ? data.talent_payment.toFixed(2) : null,
        })
        if (!saved) return editingClosed(res)

        return sendProject(req, res, 200, 'Application fee saved', data.customer_id, data.project_id)
    } catch (error) {
        return handleServerError(res, error, 'Project fee')
    }
}

// POST /project/publish: every step complete, the organization verified and the deadline still ahead
const publishProject = async (req, res) => {
    const result = projectSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const customer = await findOrganization(req, res, data)
        if (!customer) return
        if (customer.verificationStatus !== 'verified') {
            return sendError(res, 403, 'Your organization must be verified before publishing projects', 'customer_id')
        }

        const project = await projectModel.findProjectDetails(data.project_id, data.customer_id)
        if (!project) return sendError(res, 404, 'Project not found', 'project_id')
        if (project.status !== 'draft') {
            return sendError(res, 409, project.status === 'closed' ? 'This project is closed' : 'This project is already published', 'project_id')
        }

        const incomplete = Object.entries(checklist(project)).find(([, done]) => !done)
        if (incomplete) return sendError(res, 400, `Complete the ${STEP_NAMES[incomplete[0]]} step before publishing`, incomplete[0])

        if (!(await projectModel.isFuture(project.applicationDeadline))) {
            return sendError(res, 400, 'Application deadline has passed. Update the Location & Date step.', 'application_deadline')
        }

        if (!(await projectModel.publishProject(data.project_id, data.customer_id))) {
            return sendError(res, 409, 'This project is already published', 'project_id')
        }
        logger.info('Project published', { customerId: data.customer_id, projectId: data.project_id })

        return sendProject(req, res, 200, 'Project published successfully', data.customer_id, data.project_id)
    } catch (error) {
        return handleServerError(res, error, 'Project publish')
    }
}

// POST /project/details: the whole project (Preview, or continuing a draft)
const getProject = async (req, res) => {
    const result = projectSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return

        const project = await projectModel.findProjectDetails(data.project_id, data.customer_id)
        if (!project) return sendError(res, 404, 'Project not found', 'project_id')

        return res.status(200).json({ success: true, message: 'Project fetched successfully', data: await projectData(req, project) })
    } catch (error) {
        return handleServerError(res, error, 'Project details')
    }
}

// POST /project/close: published -> closed (Completed tab). Closed projects can no longer be edited.
const CLOSE_ERRORS = {
    draft: 'Only published projects can be closed',
    closed: 'This project is already closed',
}

const closeProject = async (req, res) => {
    const result = projectSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return

        const project = await projectModel.findProject(data.project_id, data.customer_id)
        if (!project) return sendError(res, 404, 'Project not found', 'project_id')
        if (project.status !== 'published') return sendError(res, 409, CLOSE_ERRORS[project.status], 'project_id')

        if (!(await projectModel.closeProject(data.project_id, data.customer_id))) {
            return sendError(res, 409, 'This project is already closed', 'project_id')
        }
        logger.info('Project closed', { customerId: data.customer_id, projectId: data.project_id })

        return sendProject(req, res, 200, 'Project closed successfully', data.customer_id, data.project_id)
    } catch (error) {
        return handleServerError(res, error, 'Project close')
    }
}

// Card badge: draft, accepting (application deadline ahead), reviewing (deadline passed), completed
const projectStage = (project, tab) => {
    if (tab === 'draft') return 'draft'
    if (tab === 'completed') return 'completed'
    return project.applicationDeadline && !project.deadlinePassed ? 'accepting' : 'reviewing'
}

const STAGE_LABELS = { draft: 'Draft', accepting: 'Accepting', reviewing: 'Reviewing', completed: 'Completed' }

// POST /project/list: the organization's projects (Active / Draft / Completed tabs)
const listProjects = async (req, res) => {
    const result = listSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return

        const [counts, rows] = await Promise.all([
            projectModel.countProjectsByTab(data.customer_id, data.search),
            projectModel.listProjects(data.customer_id, {
                tab: data.tab,
                search: data.search,
                limit: data.limit,
                offset: (data.page - 1) * data.limit,
            }),
        ])

        const projects = await Promise.all(rows.map(async (project) => {
            const stage = projectStage(project, data.tab)
            return {
                project_id: project.projectId,
                project_name: project.projectName,
                cover_image: await resolveImageUrl(req, COVER_IMAGE_DIR, project.coverImage),
                status: project.status,
                stage,
                stage_label: STAGE_LABELS[stage],
                audition_date: project.firstAuditionDate,
                application_deadline: project.applicationDeadline,
                start_date: project.startDate,
                end_date: project.endDate,
                applicants_count: project.applicantsCount,
                shortlisted_count: project.shortlistedCount,
                rounds_count: project.roundsCount,
                can_edit: projectModel.isEditable(project),
                updated_at: project.updatedAt || project.createdAt,
            }
        }))

        const total = counts[data.tab]
        return res.status(200).json({
            success: true,
            message: projects.length ? 'Projects fetched successfully' : 'No projects found',
            data: {
                tab: data.tab,
                counts,
                page: data.page,
                limit: data.limit,
                total,
                has_more: data.page * data.limit < total,
                projects,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Projects list')
    }
}

module.exports = {
    COVER_MAX_MB,
    saveBasicInfo,
    saveLocation,
    saveEligibility,
    saveRounds,
    saveRules,
    saveFee,
    publishProject,
    getProject,
    listProjects,
    closeProject,
    // Shared with the applicants APIs
    fields: { id, integer, text, optionalText, choice, withDefault, dateField, baseFields },
    projectStage,
    STAGE_LABELS,
    sendError,
    sendBadRequest,
    handleServerError,
    findOrganization,
}