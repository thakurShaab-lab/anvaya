const fs = require('fs/promises')
const path = require('path')
const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { resolveMediaUrl, resolveImageUrl } = require('../../utils/mediaUrl')
const { readVideoDuration } = require('../../utils/videoDuration')
const { fields, sendError, sendBadRequest, handleServerError } = require('../organization/project.controller')
const { cleanText } = require('./register.validation')
const { PLATFORMS, linkField } = require('./socialLinks.controller')
const { MEDIA_FIELDS } = require('./portfolioMedia.controller')
const applicationModel = require('../../models/talent/application.model')
const portfolioModel = require('../../models/talent/portfolio.model')
const { listTalentCategories } = require('../../models/talent/category.model')
const registrationFeeModel = require('../../models/organization/registrationFee.model')

const { id, integer, baseFields } = fields

// ---------- Settings ----------

// Uploaded application files: <UPLOAD_DIR>/applications
const APPLICATION_DIR = 'applications'

// Upload settings per form field (the route streams the files to disk; checked here by their real content)
const FILE_RULES = {
    document: { label: 'Document', fileType: 'document', maxSizeMb: 10, typesText: 'PDF, JPG or PNG' },
    audition_photos: { label: 'Audition photo', fileType: 'audition_photo', maxSizeMb: 10, maxCount: 5, typesText: 'JPG, PNG, WEBP or HEIC' },
    intro_video: { label: 'Introduction video', fileType: 'intro_video', maxSizeMb: 100, maxSeconds: 60, typesText: 'MP4 or MOV' },
    performance_video: { label: 'Performance video', fileType: 'performance_video', maxSizeMb: 100, typesText: 'MP4, MOV or WEBM' },
}
const LARGEST_FILE_MB = Math.max(...Object.values(FILE_RULES).map((rule) => rule.maxSizeMb))

// "Restrict to South India": Tamil Nadu, Kerala, Karnataka, Andhra Pradesh, Telangana (names or codes)
const SOUTH_INDIA_STATES = ['tamil nadu', 'tn', 'kerala', 'kl', 'karnataka', 'ka', 'andhra pradesh', 'ap', 'telangana', 'ts', 'tg']

// ---------- Request schemas ----------

const projectFields = { ...baseFields, project_id: id('Project ID') }

const formSchema = z.strictObject(projectFields)

const requiredText = (label, max) => z.string({ error: `${label} is required` })
    .transform(cleanText)
    .pipe(z.string().min(1, `${label} is required`).max(max, `${label} must be ${max} characters or less`))

// Step 1: Details (saved on the application only, not on the profile)
const detailsSchema = z.strictObject({
    ...projectFields,
    full_name: z.string({ error: 'Full name is required' })
        .transform(cleanText)
        .pipe(z.string()
            .min(2, 'Full name must be at least 2 characters')
            .max(100, 'Full name must be 100 characters or less')
            .regex(/^[\p{L}\p{M} .'-]+$/u, 'Full name can contain only letters, spaces, dots, apostrophes and hyphens')),
    category_id: id('Category ID'),
    age: integer('Age', 1, 100),
    location: requiredText('Location', 150),
    // "+91 98765 43210": digits with an optional +, spaces and hyphens
    phone: z.string({ error: 'Phone is required' }).trim()
        .refine((value) => /^\+?\d{6,15}$/.test(value.replace(/[\s-]/g, '')), 'Enter a valid phone number')
        .pipe(z.string().max(20, 'Enter a valid phone number')),
    email: z.string({ error: 'Email is required' }).trim().toLowerCase().pipe(z.email('Enter a valid email address').max(120)),
})

// Step 2: one document file (form field "document") for one of the project's documents
const documentSchema = z.strictObject({
    ...projectFields,
    project_document_id: id('Project document ID'),
})

// Step 3: audition_photos (files), intro_video, performance_video and / or youtube_link ("" removes it)
const mediaSchema = z.strictObject({
    ...projectFields,
    youtube_link: linkField(PLATFORMS.youtube),
})

const removeFileSchema = z.strictObject({
    ...projectFields,
    application_file_id: id('Application file ID'),
})

// ---------- Helpers ----------

// First eligibility rule the talent does not meet, as a message; null when eligible
const eligibilityProblem = (talent, project) => {
    if (project.minAge !== null && project.maxAge !== null) {
        if (talent.age === null) return 'Add your date of birth to your profile to apply'
        if (talent.age < project.minAge || talent.age > project.maxAge) {
            return `This project is for applicants aged ${project.minAge} to ${project.maxAge}`
        }
    }
    if (project.gender !== 'any') {
        if (!talent.gender) return 'Add your gender to your profile to apply'
        if (talent.gender !== project.gender) return `This project is only for ${project.gender} applicants`
    }
    if (project.minExperienceYears > 0) {
        if (talent.experienceYears === null) return 'Add your experience level to your profile to apply'
        if (talent.experienceYears < project.minExperienceYears) {
            return `This project needs at least ${project.minExperienceYears} years of experience`
        }
    }
    if (project.restrictToSouthIndia === '1' && !SOUTH_INDIA_STATES.includes(String(talent.state || '').trim().toLowerCase())) {
        return 'This project is only for applicants from Tamil Nadu, Kerala, Karnataka, Andhra Pradesh and Telangana'
    }
    // At least one of the required skills
    if (project.skillIds.length && !project.skillIds.some((skillId) => talent.skillIds.includes(skillId))) {
        return 'You do not have any of the skills this project requires'
    }
    return null
}

const toPaise = (amount) => Math.round(Number(amount || 0) * 100)
const toRupees = (paise) => paise / 100

// Application fee (the project's) + platform fee (wl_site_settings "platform_fee") + GST on both (the GST % of the
// talent registration fee setting), read from the database every time. Free projects: nothing to pay.
const calculateFees = async (project) => {
    const feePaise = project.isPaid === '1' ? toPaise(project.applicationFee) : 0
    const [platformFee, setting] = feePaise
        ? await Promise.all([applicationModel.findPlatformFee(), registrationFeeModel.findFeeByCustomerType('1')])
        : [0, null]
    const platformPaise = toPaise(platformFee)
    const gstPercent = setting && setting.status === '1' ? Number(setting.gstPercent || 0) : 0
    const gstPaise = Math.round(((feePaise + platformPaise) * toPaise(gstPercent)) / 10000)
    return {
        applicationFee: toRupees(feePaise),
        platformFee: toRupees(platformPaise),
        gstPercent,
        gstAmount: toRupees(gstPaise),
        totalAmount: toRupees(feePaise + platformPaise + gstPaise),
    }
}

// Documents the talent must upload: "required" ones, and "under 18" ones when the applicant is under 18
const isRequiredDocument = (document, age) => document.requirement === 'required'
    || (document.requirement === 'under_18' && age !== null && age < 18)

const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()

const removeFiles = (filePaths) => Promise.all(filePaths.map(async (filePath) => {
    try {
        await fs.unlink(filePath)
    } catch (error) {
        if (error.code !== 'ENOENT') logger.warn('Could not delete application file', { code: error.code })
    }
}))
const filePath = (fileName) => path.join(env.uploadDir, APPLICATION_DIR, fileName)

// Real file type from the first bytes of the uploaded file
const readFileStart = async (uploadPath) => {
    const handle = await fs.open(uploadPath, 'r')
    try {
        const buffer = Buffer.alloc(16)
        const { bytesRead } = await handle.read(buffer, 0, 16, 0)
        return bytesRead === 16 ? buffer : null
    } finally {
        await handle.close()
    }
}

const detectFile = (field, start) => {
    if (!start) return null
    if (field === 'document') {
        if (start.toString('ascii', 0, 5) === '%PDF-') return 'pdf'
        const image = MEDIA_FIELDS.photos.detect(start)
        return ['jpg', 'png'].includes(image) ? image : null
    }
    if (field === 'audition_photos') return MEDIA_FIELDS.photos.detect(start)
    const video = MEDIA_FIELDS.videos.detect(start)
    // The intro video length is checked, which needs an MP4 / MOV file
    if (field === 'intro_video') return ['mp4', 'mov'].includes(video) ? video : null
    return video
}

// Checks every uploaded file (size, real type, intro video length); returns { error } or { files }
const checkUploads = async (req, allowedFields) => {
    const files = []
    for (const field of allowedFields) {
        const rule = FILE_RULES[field]
        for (const file of req.files?.[field] ?? []) {
            if (file.size > rule.maxSizeMb * 1024 * 1024) {
                return { error: [400, `${rule.label} must be ${rule.maxSizeMb} MB or smaller`, field] }
            }
            const extension = detectFile(field, await readFileStart(file.path))
            if (!extension) return { error: [400, `${rule.label} must be a valid ${rule.typesText} file`, field] }

            let durationSeconds = null
            if (['mp4', 'mov'].includes(extension)) {
                const duration = await readVideoDuration(file.path)
                durationSeconds = duration === null ? null : Math.round(duration)
            }
            if (rule.maxSeconds) {
                if (durationSeconds === null) return { error: [400, `${rule.label} could not be read. Please upload another file`, field] }
                if (durationSeconds > rule.maxSeconds) {
                    return { error: [400, `${rule.label} must be ${rule.maxSeconds} seconds or shorter`, field] }
                }
            }
            files.push({
                field,
                uploadPath: file.path,
                extension,
                row: {
                    fileType: rule.fileType,
                    originalName: path.basename(file.originalname || '').replace(/[\u0000-\u001f<>"\\]/g, '').slice(0, 255),
                    fileSize: file.size,
                    durationSeconds,
                },
            })
        }
    }
    return { files }
}

// Renames the checked uploads ("<random>.part") to their final names; returns the saved paths
const keepUploads = async (files) => {
    const saved = []
    for (const file of files) {
        const fileName = `${path.basename(file.uploadPath, '.part')}.${file.extension}`
        await fs.rename(file.uploadPath, filePath(fileName))
        saved.push(filePath(fileName))
        file.row.fileName = fileName
    }
    return saved
}

// ---------- Checks shared by every step ----------

// The logged-in talent, the project and the talent's application. With forChange, also that the project is still
// open, the talent is eligible and the application is not submitted yet. Returns the context, or null (error sent).
const loadApplication = async (req, res, data, { forChange = false } = {}) => {
    const fail = (...problem) => {
        sendError(res, ...problem)
        return null
    }

    if (req.tokenCustomerId !== data.customer_id) return fail(403, 'You are not logged in to this account', 'customer_id')
    const talent = await applicationModel.findTalent(data.customer_id)
    if (!talent) return fail(404, 'Account not found', 'customer_id')
    if (talent.customerType !== '1') return fail(403, 'Only talent / artist accounts can apply to projects', 'customer_id')
    if (talent.status !== '1') return fail(403, 'Your account is inactive. Please contact support.', 'customer_id')
    if (talent.appId !== data.app_id || talent.deviceId !== data.device_id) {
        return fail(403, 'This app / device is not registered for this account', 'device_id')
    }

    const project = await applicationModel.findProjectForApplication(data.project_id)
    if (!project || project.status === 'draft' || project.organizationStatus !== '1') return fail(404, 'Project not found', 'project_id')

    const application = await applicationModel.findApplication(project.projectId, talent.customerId)
    if (forChange) {
        if (application && application.status !== 'draft') return fail(409, 'You have already applied to this project', 'project_id')
        if (!project.isOpen) return fail(409, 'Applications for this project are closed', 'project_id')
        const problem = eligibilityProblem(talent, project)
        if (problem) return fail(403, problem, 'project_id')
    }
    return { talent, project, application }
}

// Steps 2-4 need the draft saved by the Details step
const requireDraft = (res, context) => {
    if (context.application) return true
    sendError(res, 409, 'Please complete the details step first', 'project_id')
    return false
}

// ---------- Response: everything the 4 screens show ----------

const fileUrl = (req, fileName) => resolveMediaUrl(req, APPLICATION_DIR, fileName, null, env.staticFileBaseUrl)

const buildApplication = async (req, { talent, project, application }) => {
    const [files, categories, portfolioMedia, liveFees] = await Promise.all([
        application ? applicationModel.listFiles(application.applicationId) : [],
        listTalentCategories(),
        portfolioModel.findPortfolioMedia(talent.customerId),
        calculateFees(project),
    ])

    // Details: saved on the draft, or prefilled from the profile (category: the project's, if the talent has it)
    const details = application?.fullName
        ? {
            full_name: application.fullName,
            category_id: application.categoryId,
            age: application.age,
            location: application.location,
            phone: application.phone,
            email: application.email,
        }
        : {
            full_name: [talent.firstName, talent.lastName].filter(Boolean).join(' '),
            category_id: talent.categoryIds.includes(project.categoryId) ? project.categoryId : (talent.categoryIds[0] ?? null),
            age: talent.age,
            location: [talent.city, talent.state].filter(Boolean).join(', ') || null,
            phone: talent.mobileNumber,
            email: talent.email,
        }
    const digits = (value) => String(value || '').replace(/\D/g, '')
    const age = details.age ?? null

    const documents = await Promise.all(project.documents.map(async (document) => {
        const file = files.find((item) => item.fileType === 'document' && sameName(item.documentName, document.documentName))
        return {
            project_document_id: document.projectDocumentId,
            document_name: document.documentName,
            requirement: document.requirement,
            is_required: isRequiredDocument(document, age),
            status: file ? 'uploaded' : 'pending',
            file: file
                ? {
                    application_file_id: file.applicationFileId,
                    original_name: file.originalName,
                    file_size: file.fileSize,
                    url: await fileUrl(req, file.fileName),
                }
                : {},
        }
    }))

    const videoData = async (fileType) => {
        const file = files.find((item) => item.fileType === fileType)
        return file
            ? {
                application_file_id: file.applicationFileId,
                original_name: file.originalName,
                file_size: file.fileSize,
                duration_seconds: file.durationSeconds,
                url: await fileUrl(req, file.fileName),
            }
            : {}
    }
    const photos = await Promise.all(files.filter((item) => item.fileType === 'audition_photo').map(async (file) => ({
        application_file_id: file.applicationFileId,
        original_name: file.originalName,
        url: await resolveImageUrl(req, APPLICATION_DIR, file.fileName),
    })))
    const [introVideo, performanceVideo] = await Promise.all([videoData('intro_video'), videoData('performance_video')])

    const status = application?.status ?? 'not_started'
    const isDraft = status === 'draft'
    const steps = {
        details: Boolean(application?.fullName),
        documents: documents.every((document) => !document.is_required || document.status === 'uploaded'),
        media: photos.length > 0 && Boolean(introVideo.application_file_id) && Boolean(performanceVideo.application_file_id),
    }
    // Before submitting: the fee the talent will pay now; after: the fee saved on the application
    const fees = isDraft || !application
        ? liveFees
        : {
            applicationFee: Number(application.applicationFee),
            platformFee: Number(application.platformFee),
            gstPercent: Number(application.gstPercent),
            gstAmount: Number(application.gstAmount),
            totalAmount: Number(application.totalAmount),
        }

    return {
        application_id: application?.applicationId ?? null,
        // not_started, draft, applied, shortlisted or rejected
        status,
        is_submitted: Boolean(application) && !isDraft,
        applied_at: application && !isDraft ? application.appliedAt : null,
        project: {
            project_id: project.projectId,
            project_name: project.projectName,
            openings_role: project.openingsRole,
            organization_name: project.organizationName,
            application_deadline: project.applicationDeadline,
            is_open: project.isOpen,
        },
        steps,
        can_submit: isDraft && project.isOpen && steps.details && steps.documents && steps.media,
        // Step 1
        details: {
            ...details,
            category_name: categories.find((category) => category.categoryId === details.category_id)?.categoryName ?? null,
            // From the profile until the Details step is saved
            is_prefilled: !application?.fullName,
            // Same as the account's verified mobile number / the account email
            is_phone_verified: talent.isMobileVerified === 1 && digits(details.phone) !== '' && digits(details.phone) === digits(talent.mobileNumber),
            is_email_verified: sameName(details.email, talent.email),
        },
        // Step 2 ("3 of 5 uploaded · PDF, JPG or PNG up to 10MB")
        documents: {
            uploaded_count: documents.filter((document) => document.status === 'uploaded').length,
            total_count: documents.length,
            required_count: documents.filter((document) => document.is_required).length,
            allowed_types: FILE_RULES.document.typesText,
            max_size_mb: FILE_RULES.document.maxSizeMb,
            items: documents,
        },
        // Step 3
        media: {
            audition_photos: { count: photos.length, max_count: FILE_RULES.audition_photos.maxCount, items: photos },
            intro_video: { max_seconds: FILE_RULES.intro_video.maxSeconds, file: introVideo },
            performance_video: { file: performanceVideo },
            youtube_link: application?.youtubeLink ?? null,
        },
        // Review: "12 photos · 3 videos linked"
        portfolio: {
            photos_count: portfolioMedia.filter((item) => item.image).length,
            videos_count: portfolioMedia.filter((item) => item.video).length,
        },
        // Review: "₹376.42 payable on submit"
        fees: {
            is_paid: fees.totalAmount > 0,
            application_fee: fees.applicationFee,
            platform_fee: fees.platformFee,
            gst_percent: fees.gstPercent,
            gst_amount: fees.gstAmount,
            total_amount: fees.totalAmount,
            payment_status: application && !isDraft ? application.paymentStatus : null,
        },
    }
}

// Reloads the application and sends the full response
const sendApplication = async (req, res, context, message) => {
    const application = await applicationModel.findApplication(context.project.projectId, context.talent.customerId)
    return res.status(200).json({
        success: true,
        message,
        data: await buildApplication(req, { ...context, application }),
    })
}

// ---------- Handlers ----------

// POST /project/apply/form: everything for the 4 screens (opening the flow, each step, Review)
const getApplicationForm = async (req, res) => {
    const result = formSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const context = await loadApplication(req, res, result.data)
        if (!context) return null
        return sendApplication(req, res, context, 'Application fetched successfully')
    } catch (error) {
        return handleServerError(res, error, 'Application form')
    }
}

// POST /project/apply/details: step 1; creates the draft the first time
const saveDetails = async (req, res) => {
    const result = detailsSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const context = await loadApplication(req, res, data, { forChange: true })
        if (!context) return null

        const categories = await listTalentCategories()
        if (!categories.some((category) => category.categoryId === data.category_id)) {
            return sendError(res, 400, 'Select a valid category', 'category_id')
        }

        const details = {
            fullName: data.full_name,
            categoryId: data.category_id,
            age: data.age,
            location: data.location,
            phone: data.phone,
            email: data.email,
        }
        const saved = context.application
            ? await applicationModel.updateDraft(context.application.applicationId, details)
            : await applicationModel.createDraft(context.project.projectId, context.talent.customerId, details)
        if (!saved) return sendError(res, 409, 'You have already applied to this project', 'project_id')

        return sendApplication(req, res, context, 'Details saved')
    } catch (error) {
        return handleServerError(res, error, 'Application details')
    }
}

// Saves checked uploads on the draft (documents and media steps); sends the response or the error
const saveUploads = async (req, res, context, files, documentName, message) => {
    let savedPaths = []
    try {
        savedPaths = await keepUploads(files)
        const rows = files.map((file) => ({ ...file.row, documentName: documentName ?? null }))
        const saved = await applicationModel.saveFiles(context.application.applicationId, rows, FILE_RULES.audition_photos.maxCount)

        if (saved.closed || saved.photoLimitReached) {
            await removeFiles(savedPaths)
            if (saved.closed) return sendError(res, 409, 'You have already applied to this project', 'project_id')
            const left = Math.max(0, FILE_RULES.audition_photos.maxCount - saved.existingPhotos)
            return sendError(res, 409, `You can add up to ${FILE_RULES.audition_photos.maxCount} audition photos. You can add ${left} more.`, 'audition_photos')
        }
        // The replaced document / video files are no longer used
        await removeFiles(saved.replaced.map(filePath))
        logger.info('Application files uploaded', { applicationId: context.application.applicationId, files: rows.length })
        return sendApplication(req, res, context, message)
    } catch (error) {
        await removeFiles(savedPaths)
        throw error
    }
}

// POST /project/apply/document: step 2; one file for one of the project's documents (replaces the old one)
const uploadDocument = async (req, res) => {
    try {
        const result = documentSchema.safeParse(req.body ?? {})
        if (!result.success) return sendBadRequest(res, result.error)
        const data = result.data

        const checked = await checkUploads(req, ['document'])
        if (checked.error) return sendError(res, ...checked.error)
        if (!checked.files.length) return sendError(res, 400, 'Select a document to upload', 'document')

        const context = await loadApplication(req, res, data, { forChange: true })
        if (!context || !requireDraft(res, context)) return null

        const document = context.project.documents.find((item) => item.projectDocumentId === data.project_document_id)
        if (!document) return sendError(res, 404, 'This document is not needed for this project', 'project_document_id')

        return await saveUploads(req, res, context, checked.files, document.documentName, `${document.documentName} uploaded`)
    } catch (error) {
        return handleServerError(res, error, 'Application document')
    }
}

// POST /project/apply/media: step 3; audition photos (added), intro / performance video (replaced), YouTube link
const saveMedia = async (req, res) => {
    try {
        const result = mediaSchema.safeParse(req.body ?? {})
        if (!result.success) return sendBadRequest(res, result.error)
        const data = result.data

        const checked = await checkUploads(req, ['audition_photos', 'intro_video', 'performance_video'])
        if (checked.error) return sendError(res, ...checked.error)
        if (!checked.files.length && data.youtube_link === undefined) {
            return sendError(res, 400, 'Add an audition photo, a video or a YouTube link', 'audition_photos')
        }

        const context = await loadApplication(req, res, data, { forChange: true })
        if (!context || !requireDraft(res, context)) return null

        if (data.youtube_link !== undefined) {
            if (!(await applicationModel.updateDraft(context.application.applicationId, { youtubeLink: data.youtube_link }))) {
                return sendError(res, 409, 'You have already applied to this project', 'project_id')
            }
        }
        if (!checked.files.length) return sendApplication(req, res, context, 'Media saved')
        return await saveUploads(req, res, context, checked.files, null, 'Media saved')
    } catch (error) {
        return handleServerError(res, error, 'Application media')
    }
}

// POST /project/apply/remove-file: removes an uploaded document, audition photo or video of the draft
const removeApplicationFile = async (req, res) => {
    const result = removeFileSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)
    const data = result.data

    try {
        const context = await loadApplication(req, res, data, { forChange: true })
        if (!context || !requireDraft(res, context)) return null

        const removed = await applicationModel.removeFile(context.application.applicationId, data.application_file_id)
        if (removed.closed) return sendError(res, 409, 'You have already applied to this project', 'project_id')
        if (removed.notFound) return sendError(res, 404, 'File not found', 'application_file_id')

        await removeFiles([filePath(removed.fileName)])
        return sendApplication(req, res, context, 'File removed')
    } catch (error) {
        return handleServerError(res, error, 'Application file remove')
    }
}

// POST /project/apply: step 4 (Submit Application); every step must be complete
const applyToProject = async (req, res) => {
    const result = formSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const context = await loadApplication(req, res, result.data, { forChange: true })
        if (!context || !requireDraft(res, context)) return null

        const form = await buildApplication(req, context)
        const missingDocument = form.documents.items.find((document) => document.is_required && document.status !== 'uploaded')
        if (!form.steps.details) return sendError(res, 400, 'Please complete the details step first', 'project_id')
        if (missingDocument) return sendError(res, 400, `Please upload ${missingDocument.document_name}`, 'document')
        if (!form.media.audition_photos.count) return sendError(res, 400, 'Please add at least one audition photo', 'audition_photos')
        if (!form.media.intro_video.file.application_file_id) return sendError(res, 400, 'Please upload your introduction video', 'intro_video')
        if (!form.media.performance_video.file.application_file_id) return sendError(res, 400, 'Please upload your performance video', 'performance_video')

        // The fee and GST at the time of submitting; paid projects wait for the payment
        const fees = await calculateFees(context.project)
        const paid = fees.totalAmount > 0
        const submitted = await applicationModel.submitApplication(context.application.applicationId, {
            applicationFee: fees.applicationFee.toFixed(2),
            platformFee: fees.platformFee.toFixed(2),
            gstPercent: fees.gstPercent.toFixed(2),
            gstAmount: fees.gstAmount.toFixed(2),
            totalAmount: fees.totalAmount.toFixed(2),
            paymentStatus: paid ? 'pending' : 'free',
        })
        if (!submitted) return sendError(res, 409, 'You have already applied to this project', 'project_id')
        logger.info('Project application submitted', { customerId: context.talent.customerId, projectId: context.project.projectId })

        return sendApplication(req, res, context, paid
            ? 'Application submitted. Please pay the application fee to complete it.'
            : 'Application submitted successfully')
    } catch (error) {
        return handleServerError(res, error, 'Project application')
    }
}

// "Nritya Utsav 2026", id 4817, applied in 2026 -> "ANV-NU26-04817" (initials of the first two words of the project)
const applicationCode = (application, projectName) => {
    const initials = String(projectName || '').split(/\s+/).map((word) => word.replace(/[^a-z]/gi, '')[0]).filter(Boolean)
        .slice(0, 2).join('').toUpperCase() || 'PR'
    return `ANV-${initials}${String(application.appliedAt).slice(2, 4)}-${String(application.applicationId).padStart(5, '0')}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "2026-10-06 09:41:00" -> "6 Oct 2026, 9:41 AM"
const dateTimeText = (value) => {
    const [year, month, day] = String(value).slice(0, 10).split('-').map(Number)
    const [hours, minutes] = String(value).slice(11, 16).split(':').map(Number)
    return `${day} ${MONTHS[month - 1]} ${year}, ${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`
}

// POST /project/apply/submitted: Application Submitted screen (after Submit, or after paying the fee)
const getApplicationSubmitted = async (req, res) => {
    const result = formSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    try {
        const context = await loadApplication(req, res, result.data)
        if (!context) return null
        const { application, project } = context
        if (!application || application.status === 'draft') return sendError(res, 409, 'Please submit your application first', 'project_id')
        if (application.paymentStatus === 'pending') {
            return sendError(res, 409, 'Please pay the application fee to complete your application', 'project_id')
        }

        return res.status(200).json({
            success: true,
            message: 'Your application has been successfully submitted.',
            data: {
                application_id: application.applicationId,
                application_code: applicationCode(application, project.projectName),
                project_id: project.projectId,
                project_name: project.projectName,
                status: application.status,
                payment_status: application.paymentStatus,
                submitted_at: String(application.appliedAt).slice(0, 19),
                submission_date_text: dateTimeText(application.appliedAt),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Application submitted')
    }
}

module.exports = {
    loadApplication,
    calculateFees,
    APPLICATION_DIR,
    FILE_RULES,
    LARGEST_FILE_MB,
    getApplicationForm,
    saveDetails,
    uploadDocument,
    saveMedia,
    removeApplicationFile,
    applyToProject,
    getApplicationSubmitted,
    applicationCode,
    dateTimeText,
    SOUTH_INDIA_STATES,
    eligibilityProblem,
}
