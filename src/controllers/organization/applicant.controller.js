const { z } = require('zod')
const logger = require('../../utils/logger')
const env = require('../../config/env')
const { resolveImageUrl, resolveMediaUrl } = require('../../utils/mediaUrl')
const { fields, sendError, sendBadRequest, handleServerError, findOrganization } = require('./project.controller')
const applicantModel = require('../../models/organization/applicant.model')
const roundModel = require('../../models/organization/round.model')
const { listTalentCategories } = require('../../models/talent/category.model')
const applicationModel = require('../../models/talent/application.model')
const portfolioModel = require('../../models/talent/portfolio.model')
const { APPLICATION_DIR } = require('../talent/application.controller')
const { PORTFOLIO_MEDIA_DIR } = require('../talent/portfolioMedia.controller')

const { id, integer, optionalText, choice, withDefault, baseFields } = fields
const optional = (schema) => z.preprocess((value) => (value === '' || value === null ? undefined : value), schema.optional())

const STATUSES = ['applied', 'shortlisted', 'rejected']
// Applicants screen tabs / Status filter (selected = chosen in the results)
const LIST_STATUSES = [...STATUSES, 'selected']

// Applicants screen: search + Category / Age / Location / Status filters, sort and paging (all optional)
const listSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
    search: optionalText('Search', 100),
    category_id: optional(id('Category ID')),
    skill_id: optional(id('Skill ID')),
    min_age: optional(integer('Minimum age', 1, 100)),
    max_age: optional(integer('Maximum age', 1, 100)),
    state: optionalText('State', 100),
    city: optionalText('City', 100),
    status: optional(choice('Status', LIST_STATUSES)),
    sort: withDefault('score', choice('Sort', ['score', 'newest'])),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
}).refine((data) => !data.min_age || !data.max_age || data.min_age <= data.max_age, {
    path: ['max_age'], message: 'Maximum age cannot be less than the minimum age',
})

const statusSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
    application_id: id('Application ID'),
    status: choice('Status', STATUSES),
})

// Reject applicant popup: the header and the reasons
const rejectFormSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
    application_id: id('Application ID'),
})

// Reject: reason_id (one of the active reasons, shared with the applicant) + note (optional)
const rejectSchema = rejectFormSchema.extend({
    reason_id: id('Reason ID'),
    note: optionalText('Note', 500),
})

// The organization's project; sends the error and returns null when not found
const findProject = async (res, data) => {
    const project = await applicantModel.findProject(data.project_id, data.customer_id)
    if (!project) sendError(res, 404, 'Project not found', 'project_id')
    return project
}

const splitIds = (value) => (value ? String(value).split(',').map(Number).filter(Boolean) : [])

// Applicant cards: photo, name, skills ("Kathak · Bharatanatyam"), experience and city ("5 yrs · Jaipur"), score, status
const applicantCards = async (req, rows, withProject = false) => {
    const skillNames = await applicantModel.findSkillNames([...new Set(rows.flatMap((row) => splitIds(row.skillIds)))])
    return Promise.all(rows.map(async (row) => ({
        application_id: row.applicationId,
        customer_id: row.customerId,
        ...(withProject ? { project_id: row.projectId, project_name: row.projectName } : {}),
        name: `${row.firstName} ${row.lastName || ''}`.trim(),
        profile_image: await resolveImageUrl(req, 'customers', row.profileImage),
        skills: splitIds(row.skillIds).map((skillId) => skillNames.get(skillId)).filter(Boolean),
        experience_label: row.experienceLabel,
        experience_years: row.experienceYears,
        age: row.age,
        gender: row.gender,
        city: row.city,
        state: row.state,
        score: row.score === null ? null : Number(row.score),
        status: row.status,
        is_shortlisted: row.status === 'shortlisted',
        payment_status: row.paymentStatus,
        applied_at: row.appliedAt,
    })))
}

// POST /project/applicants: talents who applied to the organization's project
const listApplicants = async (req, res) => {
    const result = listSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        const project = await findProject(res, data)
        if (!project) return

        const filters = {
            search: data.search,
            categoryId: data.category_id,
            skillId: data.skill_id,
            minAge: data.min_age,
            maxAge: data.max_age,
            state: data.state,
            city: data.city,
            status: data.status,
        }
        const [{ rows, total }, counts, states] = await Promise.all([
            applicantModel.listApplicants(project.projectId, filters, {
                sort: data.sort,
                limit: data.limit,
                offset: (data.page - 1) * data.limit,
            }),
            applicantModel.countByStatus(project.projectId),
            applicantModel.findApplicantStates(project.projectId),
        ])

        const applicants = await applicantCards(req, rows)

        return res.status(200).json({
            success: true,
            message: applicants.length ? 'Applicants fetched successfully' : 'No applicants found',
            data: {
                project: { project_id: project.projectId, project_name: project.projectName, status: project.status },
                counts,
                filter_options: { states, statuses: LIST_STATUSES, sort: ['score', 'newest'] },
                page: data.page,
                limit: data.limit,
                total,
                has_more: data.page * data.limit < total,
                applicants,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Project applicants')
    }
}

// All applicants of the organization's projects: every filter optional (Applicants screen + Filters sheet)
const PROJECT_TYPES = ['in_person', 'online', 'hybrid']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const allListSchema = z.strictObject({
    ...baseFields,
    project_id: optional(id('Project ID')),
    search: optionalText('Search', 100),
    category_id: optional(id('Category ID')),
    skill_id: optional(id('Skill ID')),
    min_age: optional(integer('Minimum age', 1, 100)),
    max_age: optional(integer('Maximum age', 1, 100)),
    state: optionalText('Location', 100),
    city: optionalText('City', 100),
    status: optional(choice('Status', LIST_STATUSES)),
    project_type: withDefault('any', choice('Project type', ['any', ...PROJECT_TYPES])),
    audition_month: optional(z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Audition date must be a month like 2026-11')),
    deadline_days: optional(integer('Application deadline', 1, 365)),
    free_only: z.preprocess((value) => String(value ?? '0').trim().toLowerCase() || '0', choice('Free only', ['0', '1', 'true', 'false'])),
    // popularity = highest score first (same as score)
    sort: withDefault('popularity', choice('Sort', ['popularity', 'score', 'newest'])),
    page: withDefault('1', integer('Page', 1, 100000)),
    limit: withDefault('20', integer('Limit', 1, 50)),
}).refine((data) => !data.min_age || !data.max_age || data.min_age <= data.max_age, {
    path: ['max_age'], message: 'Maximum age cannot be less than the minimum age',
})

// "2026-11" -> { from: '2026-11-01', to: '2026-12-01' }
const monthRange = (month) => {
    if (!month) return null
    const [year, monthNumber] = month.split('-').map(Number)
    const next = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, '0')}`
    return { from: `${month}-01`, to: `${next}-01` }
}
const monthLabel = (month) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

// POST /applicants: talents who applied to any of the logged-in organization's projects
const listAllApplicants = async (req, res) => {
    const result = allListSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        // project_id (optional) must be one of the organization's projects
        if (data.project_id && !(await findProject(res, data))) return

        const organization = { organizationId: data.customer_id }
        const scope = { ...organization, projectId: data.project_id }
        const filters = {
            search: data.search,
            categoryId: data.category_id,
            skillId: data.skill_id,
            minAge: data.min_age,
            maxAge: data.max_age,
            state: data.state,
            city: data.city,
            status: data.status,
            projectType: data.project_type === 'any' ? null : data.project_type,
            auditionMonth: monthRange(data.audition_month),
            deadlineDays: data.deadline_days,
            freeOnly: ['1', 'true'].includes(data.free_only),
        }
        const [{ rows, total }, counts, states, projects, months, categories] = await Promise.all([
            applicantModel.listApplicants(scope, filters, {
                sort: data.sort === 'newest' ? 'newest' : 'score',
                limit: data.limit,
                offset: (data.page - 1) * data.limit,
            }),
            applicantModel.countByStatus(scope),
            applicantModel.findApplicantStates(organization),
            applicantModel.listOrganizationProjects(data.customer_id),
            applicantModel.findAuditionMonths(data.customer_id),
            listTalentCategories(),
        ])
        const applicants = await applicantCards(req, rows, true)
        const appliedFilters = [data.project_id, data.category_id, data.skill_id, data.min_age || data.max_age, data.state, data.city,
            data.status, filters.projectType, data.audition_month, data.deadline_days, filters.freeOnly].filter(Boolean).length

        return res.status(200).json({
            success: true,
            message: applicants.length ? 'Applicants fetched successfully' : 'No applicants found',
            data: {
                counts,
                applied_filters: appliedFilters,
                filter_options: {
                    projects: projects.map((project) => ({ project_id: project.projectId, project_name: project.projectName })),
                    categories: categories.map((category) => ({ category_id: category.categoryId, category_name: category.categoryName })),
                    states,
                    statuses: LIST_STATUSES,
                    project_types: [
                        { value: 'any', label: 'Any' },
                        { value: 'in_person', label: 'In person' },
                        { value: 'online', label: 'Online' },
                        { value: 'hybrid', label: 'Hybrid' },
                    ],
                    audition_months: months.map((month) => ({ value: month, label: monthLabel(month) })),
                    deadline_days: [
                        { value: '7', label: 'Next 7 days' },
                        { value: '14', label: 'Next 14 days' },
                        { value: '30', label: 'Next 30 days' },
                    ],
                    sort: [
                        { value: 'popularity', label: 'Popularity' },
                        { value: 'newest', label: 'Newest' },
                    ],
                },
                page: data.page,
                limit: data.limit,
                total,
                total_pages: Math.ceil(total / data.limit),
                has_more: data.page * data.limit < total,
                applicants,
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'All applicants')
    }
}

const STATUS_MESSAGES = {
    shortlisted: 'Applicant shortlisted',
    rejected: 'Applicant rejected',
    applied: 'Applicant moved back to applied',
}

// POST /project/applicant-status: Shortlist / reject an applicant, or move them back to applied
const updateApplicantStatus = async (req, res) => {
    const result = statusSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        if (!(await findOrganization(req, res, data))) return
        const project = await findProject(res, data)
        if (!project) return

        const application = await applicantModel.findApplication(data.application_id, project.projectId)
        if (!application) return sendError(res, 404, 'Applicant not found for this project', 'application_id')

        if (application.status !== data.status) {
            await applicantModel.updateApplicationStatus(data.application_id, project.projectId, data.status)
            logger.info('Applicant status changed', { projectId: project.projectId, applicationId: data.application_id, status: data.status })
        }

        return res.status(200).json({
            success: true,
            message: STATUS_MESSAGES[data.status],
            data: {
                application_id: data.application_id,
                project_id: project.projectId,
                status: data.status,
                is_shortlisted: data.status === 'shortlisted',
                counts: await applicantModel.countByStatus(project.projectId),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Applicant status')
    }
}

// "Nritya Utsav 2026 · Round 1"
const rejectSubtitle = (applicant) => [applicant.projectName, applicant.roundNumber ? `Round ${applicant.roundNumber}` : null]
    .filter(Boolean).join(' · ')

// The organization's project and the applicant; sends the error and returns null when not found
const loadRejectApplicant = async (req, res, data) => {
    if (!(await findOrganization(req, res, data))) return null
    const project = await findProject(res, data)
    if (!project) return null
    const applicant = await applicantModel.findRejectApplicant(data.application_id, project.projectId)
    if (!applicant) {
        sendError(res, 404, 'Applicant not found for this project', 'application_id')
        return null
    }
    return { project, applicant }
}

// POST /project/applicant/reject-form: Reject <name>? popup (header + active reasons)
const getRejectForm = async (req, res) => {
    const result = rejectFormSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const loaded = await loadRejectApplicant(req, res, data)
        if (!loaded) return
        const { project, applicant } = loaded
        const reasons = await applicantModel.listRejectReasons()

        return res.status(200).json({
            success: true,
            message: reasons.length ? 'Reject reasons fetched successfully' : 'No reject reasons are available right now',
            data: {
                application_id: applicant.applicationId,
                project_id: project.projectId,
                status: applicant.status,
                title: `Reject ${applicant.name}?`,
                name: applicant.name,
                profile_image: await resolveImageUrl(req, 'customers', applicant.profileImage),
                project_name: applicant.projectName,
                round_number: applicant.roundNumber,
                subtitle: rejectSubtitle(applicant),
                reasons: reasons.map((reason) => ({ reason_id: reason.reasonId, reason_name: reason.reasonName })),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Reject form')
    }
}

// POST /project/applicant/reject: rejects the applicant with the reason (and note); the talent is notified
const rejectApplicant = async (req, res) => {
    const result = rejectSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const loaded = await loadRejectApplicant(req, res, data)
        if (!loaded) return
        const { project, applicant } = loaded
        if (applicant.status === 'rejected') return sendError(res, 409, 'This applicant is already rejected', 'application_id')
        if (applicant.status === 'selected') return sendError(res, 409, 'A selected applicant cannot be rejected', 'application_id')

        const reason = await applicantModel.findRejectReason(data.reason_id)
        if (!reason) return sendError(res, 400, 'Select a valid reason', 'reason_id')

        await applicantModel.updateApplicationStatus(applicant.applicationId, project.projectId, 'rejected', {
            reasonId: reason.reasonId,
            reasonName: reason.reasonName,
            note: data.note,
        })
        logger.info('Applicant rejected', { projectId: project.projectId, applicationId: applicant.applicationId, reasonId: reason.reasonId })

        return res.status(200).json({
            success: true,
            message: `${applicant.name} has been rejected`,
            data: {
                application_id: applicant.applicationId,
                project_id: project.projectId,
                status: 'rejected',
                reason_id: reason.reasonId,
                reason_name: reason.reasonName,
                note: data.note,
                counts: await applicantModel.countByStatus(project.projectId),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Reject applicant')
    }
}

// ---------- Applicant detail and Move to Next Round ----------

const applicantSchema = z.strictObject({
    ...baseFields,
    project_id: id('Project ID'),
    application_id: id('Application ID'),
})

const DETAIL_TABS = [
    { key: 'profile', label: 'Profile' },
    { key: 'portfolio', label: 'Portfolio' },
    { key: 'application', label: 'Application' },
    { key: 'documents', label: 'Documents' },
    { key: 'media', label: 'Media' },
]
const STATUS_LABELS = { applied: 'Applied', under_review: 'Under review', shortlisted: 'Shortlisted', selected: 'Selected', rejected: 'Rejected' }
// Applicants who can still be shortlisted, rejected or moved to the next round
const OPEN_STATUSES = ['applied', 'under_review', 'shortlisted']

// Videos and documents: null when the file is missing; photos: the "no image" picture
const applicationFileUrl = (req, fileName) => resolveMediaUrl(req, APPLICATION_DIR, fileName, null, env.staticFileBaseUrl)
const portfolioFileUrl = (req, fileName) => resolveMediaUrl(req, PORTFOLIO_MEDIA_DIR, fileName, null, env.staticFileBaseUrl)
const scoreOf = (value) => (value === null || value === undefined ? null : Number(value))

// The applicant's latest round (moved to), and the project round after it
const roundProgress = (rounds) => {
    const reached = rounds.filter((round) => round.result)
    const current = reached.at(-1) ?? null
    const next = rounds.find((round) => round.roundNumber > (current?.roundNumber ?? 0)) ?? null
    return { current, next }
}

// The applicant and their rounds for the organization's project; sends the error and returns null when not found
const loadApplicant = async (req, res, data) => {
    if (!(await findOrganization(req, res, data))) return null
    const project = await findProject(res, data)
    if (!project) return null
    const applicant = await applicantModel.findApplicantDetail(data.application_id, project.projectId)
    if (!applicant) {
        sendError(res, 404, 'Applicant not found for this project', 'application_id')
        return null
    }
    const rounds = await applicantModel.listApplicantRounds(applicant.applicationId, project.projectId)
    return { project, applicant, rounds }
}

// POST /project/applicant/details: Applicant detail screen (header, Profile, Portfolio, Application, Documents, Media)
const getApplicantDetail = async (req, res) => {
    const result = applicantSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const loaded = await loadApplicant(req, res, data)
        if (!loaded) return
        const { project, applicant, rounds } = loaded

        const [categories, skillNames, files, projectInfo, media, achievements] = await Promise.all([
            listTalentCategories(),
            applicantModel.findSkillNames(splitIds(applicant.skillIds)),
            applicationModel.listFiles(applicant.applicationId),
            applicationModel.findProjectForApplication(project.projectId),
            portfolioModel.findPortfolioMedia(applicant.customerId),
            portfolioModel.findAchievements(applicant.customerId),
        ])
        const categoryName = (categoryId) => categories.find((category) => category.categoryId === categoryId)?.categoryName ?? null
        const talentCategories = splitIds(applicant.categoryIds).map(categoryName).filter(Boolean)
        const skills = splitIds(applicant.skillIds).map((skillId) => skillNames.get(skillId)).filter(Boolean)
        const name = `${applicant.firstName} ${applicant.lastName || ''}`.trim()
        const { current, next } = roundProgress(rounds)
        const isOpen = OPEN_STATUSES.includes(applicant.status)

        // Header: "Classical Dance · 25 · Jaipur", "5 yrs exp", "R1 · 8.6"
        const headline = talentCategories[0] ?? skills[0] ?? null
        const roundScore = scoreOf(current?.result?.score)
        const experienceYears = applicant.experienceYears

        // Application step 2 documents: the project's list with the uploaded file
        const documents = await Promise.all((projectInfo?.documents ?? []).map(async (document) => {
            const file = files.find((item) => item.fileType === 'document' && String(item.documentName).trim().toLowerCase() === document.documentName.trim().toLowerCase())
            return {
                project_document_id: document.projectDocumentId,
                document_name: document.documentName,
                requirement: document.requirement,
                status: file ? 'uploaded' : 'pending',
                file: file
                    ? { application_file_id: file.applicationFileId, original_name: file.originalName, file_size: file.fileSize, url: await applicationFileUrl(req, file.fileName) }
                    : {},
            }
        }))
        const uploadedDocuments = documents.filter((document) => document.status === 'uploaded').length

        // Application step 3 media
        const photos = await Promise.all(files.filter((item) => item.fileType === 'audition_photo').map(async (file) => ({
            application_file_id: file.applicationFileId,
            type: 'photo',
            url: await resolveImageUrl(req, APPLICATION_DIR, file.fileName),
        })))
        const video = async (fileType) => {
            const file = files.find((item) => item.fileType === fileType)
            return file
                ? { application_file_id: file.applicationFileId, type: 'video', duration_seconds: file.durationSeconds, url: await applicationFileUrl(req, file.fileName) }
                : {}
        }
        const [introVideo, performanceVideo] = await Promise.all([video('intro_video'), video('performance_video')])
        // Profile tab "Audition Media" row: videos first, then photos
        const auditionMedia = [introVideo, performanceVideo].filter((item) => item.url).concat(photos)

        // The talent's portfolio (photos and videos, newest first)
        const portfolioItems = await Promise.all(media.filter((item) => item.image || item.video).reverse().map(async (item) => ({
            id: item.id,
            type: item.image ? 'photo' : 'video',
            url: item.image ? await resolveImageUrl(req, PORTFOLIO_MEDIA_DIR, item.image) : await portfolioFileUrl(req, item.video),
        })))

        return res.status(200).json({
            success: true,
            message: 'Applicant fetched successfully',
            data: {
                application_id: applicant.applicationId,
                project_id: project.projectId,
                project_name: project.projectName,
                status: applicant.status,
                status_label: STATUS_LABELS[applicant.status] ?? applicant.status,
                is_shortlisted: applicant.status === 'shortlisted',
                header: {
                    customer_id: applicant.customerId,
                    name,
                    profile_image: await resolveImageUrl(req, 'customers', applicant.profileImage),
                    is_verified: applicant.isVerified,
                    category: headline,
                    age: applicant.age,
                    city: applicant.city,
                    subtitle: [headline, applicant.age, applicant.city].filter((value) => value !== null && value !== undefined && value !== '').join(' · '),
                    experience_years: experienceYears,
                    experience_text: experienceYears === null ? null : `${experienceYears} yrs exp`,
                    score: scoreOf(applicant.score),
                    round_number: current?.roundNumber ?? null,
                    round_score: roundScore,
                    round_text: current ? `R${current.roundNumber}${roundScore === null ? '' : ` · ${roundScore}`}` : null,
                },
                tabs: DETAIL_TABS,
                profile: {
                    about: applicant.biography || null,
                    categories: talentCategories,
                    skills,
                    experience_label: applicant.experienceLabel,
                    gender: applicant.gender,
                    state: applicant.state,
                    audition_media: auditionMedia.slice(0, 3),
                    audition_media_count: auditionMedia.length,
                    documents_count: { uploaded: uploadedDocuments, total: documents.length, text: `${uploadedDocuments}/${documents.length} uploaded` },
                    achievements_count: achievements.length,
                },
                portfolio: { count: portfolioItems.length, items: portfolioItems },
                application: {
                    full_name: applicant.fullName,
                    category_name: categoryName(applicant.applicationCategoryId),
                    age: applicant.applicationAge,
                    location: applicant.location,
                    phone: applicant.phone,
                    email: applicant.email,
                    applied_at: applicant.appliedAt,
                    payment_status: applicant.paymentStatus,
                    rejection: applicant.status === 'rejected' && (applicant.rejectReason || applicant.rejectNote)
                        ? { reason: applicant.rejectReason ?? null, note: applicant.rejectNote ?? null }
                        : {},
                    rounds: rounds.map((round) => ({
                        round_number: round.roundNumber,
                        round_name: round.roundName,
                        round_date: round.roundDate,
                        mode: round.mode,
                        // not_started: not moved to this round yet
                        status: round.result?.status ?? 'not_started',
                        score: scoreOf(round.result?.score),
                        remarks: round.result?.remarks ?? null,
                    })),
                    current_round: current ? { round_number: current.roundNumber, round_name: current.roundName } : {},
                    next_round: next ? { round_number: next.roundNumber, round_name: next.roundName } : {},
                },
                documents: { uploaded_count: uploadedDocuments, total_count: documents.length, items: documents },
                media: {
                    audition_photos: photos,
                    intro_video: introVideo,
                    performance_video: performanceVideo,
                    youtube_link: applicant.youtubeLink,
                },
                achievements: {
                    count: achievements.length,
                    items: achievements.map((item) => ({ id: item.id, title: item.title, awarded_by: item.awardedBy, year: item.year })),
                },
                // Buttons: Reject, Shortlist (POST /project/applicant-status), Move to Next Round
                actions: {
                    can_reject: isOpen,
                    can_shortlist: isOpen && applicant.status !== 'shortlisted',
                    can_move_next_round: isOpen && Boolean(next),
                },
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Applicant detail')
    }
}

// POST /project/applicant/next-round: moves the applicant to the project's next audition round
const moveApplicantToNextRound = async (req, res) => {
    const result = applicantSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const loaded = await loadApplicant(req, res, data)
        if (!loaded) return
        const { project, applicant, rounds } = loaded

        if (applicant.status === 'rejected') return sendError(res, 409, 'A rejected applicant cannot be moved to the next round', 'application_id')
        if (applicant.status === 'selected') return sendError(res, 409, 'This applicant is already selected', 'application_id')
        if (!rounds.length) return sendError(res, 409, 'This project has no audition rounds', 'project_id')
        const { next } = roundProgress(rounds)
        if (!next) return sendError(res, 409, 'This applicant is already in the last round', 'application_id')

        // Same as Schedule Audition for one applicant: the next round with a time slot, the talent is notified
        const round = await roundModel.findRound(project.projectId, data.customer_id, next.roundNumber)
        const moved = await roundModel.scheduleApplicants({ projectId: project.projectId, round, applicationIds: [applicant.applicationId] })
        if (moved.notOpen) return sendError(res, 409, 'This applicant can no longer be moved to the next round', 'application_id')
        if (moved.full) return sendError(res, 409, `Round ${next.roundNumber} has no places left`, 'application_id')
        logger.info('Applicant moved to next round', { projectId: project.projectId, applicationId: applicant.applicationId, round: next.roundNumber })

        const after = roundProgress(await applicantModel.listApplicantRounds(applicant.applicationId, project.projectId))
        return res.status(200).json({
            success: true,
            message: `${`${applicant.firstName} ${applicant.lastName || ''}`.trim()} moved to Round ${next.roundNumber}`,
            data: {
                application_id: applicant.applicationId,
                project_id: project.projectId,
                status: 'shortlisted',
                current_round: { round_number: next.roundNumber, round_name: next.roundName },
                next_round: after.next ? { round_number: after.next.roundNumber, round_name: after.next.roundName } : {},
                can_move_next_round: Boolean(after.next),
                counts: await applicantModel.countByStatus(project.projectId),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Move to next round')
    }
}

// ---------- Publish results ----------

const resultsSchema = z.strictObject({ ...baseFields, project_id: id('Project ID') })

const PUBLISH_NOTE = "Results become visible on the project page and can't be edited after 24 hours."
const person = (row) => (row ? { customer_id: row.customerId, name: row.name } : {})

// The organization's project for publishing; sends the error and returns null when not found
const loadResultsProject = async (req, res, data) => {
    if (!(await findOrganization(req, res, data))) return null
    const project = await applicantModel.findResultsProject(data.project_id, data.customer_id)
    if (!project) sendError(res, 404, 'Project not found', 'project_id')
    return project
}

// Popup data (and the state after publishing)
const resultsData = (project, summary) => {
    const isPublished = Boolean(project.resultsAnnouncedAt)
    return {
        project_id: project.projectId,
        project_name: project.projectName,
        title: 'Publish results?',
        note: PUBLISH_NOTE,
        winner: person(summary.winner),
        runner_up: person(summary.runnerUp),
        selected_count: summary.selected,
        notify_count: summary.participants,
        notify_text: `${summary.participants} participant${summary.participants === 1 ? '' : 's'}`,
        is_published: isPublished,
        results_announced_at: project.resultsAnnouncedAt,
        // Results can be changed until this time (24 hours after publishing)
        editable_until: isPublished ? project.editableUntil : null,
        is_editable: project.isEditable,
        can_publish: !isPublished && project.status !== 'draft' && summary.selected > 0,
    }
}

// POST /project/results/summary: Publish results? popup (winner, selected count, participants to notify)
const getResultsSummary = async (req, res) => {
    const result = resultsSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const project = await loadResultsProject(req, res, data)
        if (!project) return
        const summary = await applicantModel.findResultsSummary(project.projectId)
        return res.status(200).json({ success: true, message: 'Results summary fetched successfully', data: resultsData(project, summary) })
    } catch (error) {
        return handleServerError(res, error, 'Results summary')
    }
}

// POST /project/results/publish: makes the results visible to talents and notifies every participant
const publishResults = async (req, res) => {
    const result = resultsSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const project = await loadResultsProject(req, res, data)
        if (!project) return
        if (project.status === 'draft') return sendError(res, 409, 'Publish the project before publishing its results', 'project_id')
        if (project.resultsAnnouncedAt) return sendError(res, 409, 'Results for this project are already published', 'project_id')

        const summary = await applicantModel.findResultsSummary(project.projectId)
        if (!summary.selected) return sendError(res, 400, 'Select at least one applicant before publishing the results', 'project_id')

        if (!(await applicantModel.publishResults(project.projectId, data.customer_id))) {
            return sendError(res, 409, 'Results for this project are already published', 'project_id')
        }
        logger.info('Project results published', { projectId: project.projectId, notified: summary.participants })

        const published = await applicantModel.findResultsProject(project.projectId, data.customer_id)
        return res.status(200).json({
            success: true,
            message: `Results published. ${summary.participants} participant${summary.participants === 1 ? '' : 's'} notified.`,
            data: resultsData(published, summary),
        })
    } catch (error) {
        return handleServerError(res, error, 'Publish results')
    }
}

module.exports = {
    listApplicants,
    listAllApplicants,
    updateApplicantStatus,
    getRejectForm,
    rejectApplicant,
    getApplicantDetail,
    moveApplicantToNextRound,
    getResultsSummary,
    publishResults,
}
