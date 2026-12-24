const { and, asc, count, desc, eq, inArray, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlExperienceLevels } = require('../../schema/wl-experience-levels')
const { wlProjects } = require('../../schema/wl-projects')
const { wlProjectSkills } = require('../../schema/wl-project-skills')
const { wlProjectApplications } = require('../../schema/wl-project-applications')
const { wlProjectDocuments } = require('../../schema/wl-project-documents')
const { wlApplicationFiles } = require('../../schema/wl-application-files')
const { wlApplicationPayments } = require('../../schema/wl-application-payments')
const { wlSiteSettings } = require('../../schema/wl-site-settings')

const splitIds = (value) => (value ? String(value).split(',').map(Number).filter(Boolean) : [])

// The talent with what the eligibility check needs: age, gender, state, skills and experience
const findTalent = async (customerId) => {
    const [customer] = await db
        .select({
            customerId: wlCustomers.customerId,
            customerType: wlCustomers.customerType,
            status: wlCustomers.status,
            appId: wlCustomers.appId,
            deviceId: wlCustomers.deviceId,
            gender: wlCustomers.gender,
            state: wlCustomers.state,
            // Apply for Audition: Details step prefill
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            city: wlCustomers.city,
            mobileNumber: wlCustomers.mobileNumber,
            isMobileVerified: wlCustomers.isMobileVerified,
            email: wlCustomers.email,
            age: sql`TIMESTAMPDIFF(YEAR, ${wlCustomers.dateOfBirth}, CURDATE())`.mapWith((value) => (value === null ? null : Number(value))),
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)
    if (!customer) return null

    const [portfolio] = await db
        .select({ skillId: wlPortfolio.skillId, skillCatId: wlPortfolio.skillCatId, experienceYears: wlExperienceLevels.minYears })
        .from(wlPortfolio)
        .leftJoin(wlExperienceLevels, sql`${wlExperienceLevels.experienceId} = ${wlPortfolio.experience}`)
        .where(eq(wlPortfolio.customerId, customerId))
        .orderBy(desc(wlPortfolio.portfolioId))
        .limit(1)

    return {
        ...customer,
        skillIds: splitIds(portfolio?.skillId),
        categoryIds: splitIds(portfolio?.skillCatId),
        experienceYears: portfolio?.experienceYears ?? null,
    }
}

// The project with its eligibility rules; isOpen = published and the application deadline is ahead
const findProjectForApplication = async (projectId) => {
    const [project] = await db
        .select({
            projectId: wlProjects.projectId,
            projectName: wlProjects.projectName,
            coverImage: wlProjects.coverImage,
            openingsRole: wlProjects.openingsRole,
            organizationName: wlCustomers.organizationName,
            organizationStatus: wlCustomers.status,
            categoryId: wlProjects.categoryId,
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
        .innerJoin(wlCustomers, eq(wlCustomers.customerId, wlProjects.customerId))
        .where(eq(wlProjects.projectId, projectId))
        .limit(1)
    if (!project) return null

    const [skills, documents] = await Promise.all([
        db.select({ skillId: wlProjectSkills.skillId })
            .from(wlProjectSkills)
            .where(eq(wlProjectSkills.projectId, projectId)),
        // Documents the organization asks for (Documents step)
        db.select({
            projectDocumentId: wlProjectDocuments.projectDocumentId,
            documentName: wlProjectDocuments.documentName,
            requirement: wlProjectDocuments.requirement,
        })
            .from(wlProjectDocuments)
            .where(eq(wlProjectDocuments.projectId, projectId))
            .orderBy(asc(wlProjectDocuments.sortOrder), asc(wlProjectDocuments.projectDocumentId)),
    ])

    return { ...project, skillIds: skills.map((row) => row.skillId), documents }
}

// The talent's application to the project (draft or submitted), or null
const findApplication = async (projectId, customerId) => {
    const [application] = await db
        .select({
            applicationId: wlProjectApplications.applicationId,
            status: wlProjectApplications.status,
            applicationFee: wlProjectApplications.applicationFee,
            platformFee: wlProjectApplications.platformFee,
            gstPercent: wlProjectApplications.gstPercent,
            gstAmount: wlProjectApplications.gstAmount,
            totalAmount: wlProjectApplications.totalAmount,
            paymentStatus: wlProjectApplications.paymentStatus,
            fullName: wlProjectApplications.fullName,
            categoryId: wlProjectApplications.categoryId,
            age: wlProjectApplications.age,
            location: wlProjectApplications.location,
            phone: wlProjectApplications.phone,
            email: wlProjectApplications.email,
            youtubeLink: wlProjectApplications.youtubeLink,
            appliedAt: wlProjectApplications.appliedAt,
        })
        .from(wlProjectApplications)
        .where(and(eq(wlProjectApplications.projectId, projectId), eq(wlProjectApplications.customerId, customerId)))
        .limit(1)

    return application || null
}

const listFiles = (applicationId) => db
    .select({
        applicationFileId: wlApplicationFiles.applicationFileId,
        fileType: wlApplicationFiles.fileType,
        documentName: wlApplicationFiles.documentName,
        fileName: wlApplicationFiles.fileName,
        originalName: wlApplicationFiles.originalName,
        fileSize: wlApplicationFiles.fileSize,
        durationSeconds: wlApplicationFiles.durationSeconds,
    })
    .from(wlApplicationFiles)
    .where(eq(wlApplicationFiles.applicationId, applicationId))
    .orderBy(asc(wlApplicationFiles.applicationFileId))

// Details step of a new application: creates the draft. False when the talent already has one (unique project + talent).
const createDraft = async (projectId, customerId, details) => {
    try {
        await db.insert(wlProjectApplications).values({
            ...details,
            projectId,
            customerId,
            status: 'draft',
            paymentStatus: 'free',
            appliedAt: sql`NOW()`,
        })
        return true
    } catch (error) {
        if ((error.cause || error).code === 'ER_DUP_ENTRY') return false
        throw error
    }
}

// Changes a draft (Details step, YouTube link); false when it is no longer a draft
const updateDraft = async (applicationId, values) => {
    const [result] = await db
        .update(wlProjectApplications)
        .set({ ...values, updatedAt: sql`NOW()` })
        .where(and(eq(wlProjectApplications.applicationId, applicationId), eq(wlProjectApplications.status, 'draft')))
    return result.affectedRows > 0
}

// Locks the draft for a file change; false when it is no longer a draft
const lockDraft = async (tx, applicationId) => {
    const [row] = await tx
        .select({ applicationId: wlProjectApplications.applicationId })
        .from(wlProjectApplications)
        .where(and(eq(wlProjectApplications.applicationId, applicationId), eq(wlProjectApplications.status, 'draft')))
        .for('update')
    return Boolean(row)
}

// Adds files to a draft. A new document replaces the file of the same document, a new intro / performance video
// replaces the old one; audition photos are added up to photoLimit.
// Returns { closed } (not a draft any more), { photoLimitReached, existingPhotos } or { replaced: [old file names] }
const saveFiles = (applicationId, rows, photoLimit) => db.transaction(async (tx) => {
    if (!(await lockDraft(tx, applicationId))) return { closed: true }

    const newPhotos = rows.filter((row) => row.fileType === 'audition_photo').length
    if (newPhotos) {
        const [{ total }] = await tx
            .select({ total: count() })
            .from(wlApplicationFiles)
            .where(and(eq(wlApplicationFiles.applicationId, applicationId), eq(wlApplicationFiles.fileType, 'audition_photo')))
        if (Number(total) + newPhotos > photoLimit) return { photoLimitReached: true, existingPhotos: Number(total) }
    }

    const replacedTypes = rows.filter((row) => ['intro_video', 'performance_video'].includes(row.fileType)).map((row) => row.fileType)
    const documentNames = rows.filter((row) => row.fileType === 'document').map((row) => row.documentName)
    const replaceWhere = (column, values) => and(eq(wlApplicationFiles.applicationId, applicationId), inArray(column, values))

    const replaced = []
    for (const [column, values] of [[wlApplicationFiles.fileType, replacedTypes], [wlApplicationFiles.documentName, documentNames]]) {
        if (!values.length) continue
        const old = await tx.select({ fileName: wlApplicationFiles.fileName }).from(wlApplicationFiles).where(replaceWhere(column, values))
        replaced.push(...old.map((row) => row.fileName))
        await tx.delete(wlApplicationFiles).where(replaceWhere(column, values))
    }

    await tx.insert(wlApplicationFiles).values(rows.map((row) => ({ ...row, applicationId, createdAt: sql`NOW()` })))
    return { replaced }
})

// Removes one file of a draft; returns { closed }, { notFound } or { fileName }
const removeFile = (applicationId, applicationFileId) => db.transaction(async (tx) => {
    if (!(await lockDraft(tx, applicationId))) return { closed: true }

    const where = and(eq(wlApplicationFiles.applicationFileId, applicationFileId), eq(wlApplicationFiles.applicationId, applicationId))
    const [file] = await tx.select({ fileName: wlApplicationFiles.fileName }).from(wlApplicationFiles).where(where)
    if (!file) return { notFound: true }

    await tx.delete(wlApplicationFiles).where(where)
    return { fileName: file.fileName }
})

// Submit: the draft becomes an application with its fee; false when it is no longer a draft
const submitApplication = async (applicationId, values) => {
    const [result] = await db
        .update(wlProjectApplications)
        .set({ ...values, status: 'applied', appliedAt: sql`NOW()`, updatedAt: sql`NOW()` })
        .where(and(eq(wlProjectApplications.applicationId, applicationId), eq(wlProjectApplications.status, 'draft')))
    return result.affectedRows > 0
}

// Platform fee charged on paid applications: wl_site_settings "platform_fee" (read every time; null when not set)
const findPlatformFee = async () => {
    const [setting] = await db
        .select({ value: wlSiteSettings.settingValue })
        .from(wlSiteSettings)
        .where(eq(wlSiteSettings.settingKey, 'platform_fee'))
        .limit(1)
    const amount = Number(setting?.value)
    return Number.isFinite(amount) && amount > 0 ? amount : 0
}

// The successful payment of an application (receipt), or null
const findPayment = async (applicationId) => {
    const [payment] = await db
        .select({
            paymentId: wlApplicationPayments.paymentId,
            transactionRef: wlApplicationPayments.transactionRef,
            amount: wlApplicationPayments.amount,
            currency: wlApplicationPayments.currency,
            paymentMethod: wlApplicationPayments.paymentMethod,
            upiId: wlApplicationPayments.upiId,
            paidAt: wlApplicationPayments.paidAt,
        })
        .from(wlApplicationPayments)
        .where(and(eq(wlApplicationPayments.applicationId, applicationId), eq(wlApplicationPayments.status, 'success')))
        .orderBy(desc(wlApplicationPayments.paymentId))
        .limit(1)
    return payment || null
}

// UPI ID of the talent's last UPI payment (prefilled on the Application Fee screen), or null
const findLastUpiId = async (customerId) => {
    const [payment] = await db
        .select({ upiId: wlApplicationPayments.upiId })
        .from(wlApplicationPayments)
        .where(and(
            eq(wlApplicationPayments.customerId, customerId),
            eq(wlApplicationPayments.paymentMethod, 'upi'),
            eq(wlApplicationPayments.status, 'success'),
        ))
        .orderBy(desc(wlApplicationPayments.paymentId))
        .limit(1)
    return payment?.upiId || null
}

// Pay: records the payment and marks the submitted application paid with the amounts paid (fees), in one transaction.
// False when it is not waiting for a payment any more (already paid, or paid by a parallel request).
const payApplication = (applicationId, fees, payment) => db.transaction(async (tx) => {
    const [application] = await tx
        .select({ applicationId: wlProjectApplications.applicationId })
        .from(wlProjectApplications)
        .where(and(
            eq(wlProjectApplications.applicationId, applicationId),
            sql`${wlProjectApplications.status} <> 'draft'`,
            eq(wlProjectApplications.paymentStatus, 'pending'),
        ))
        .for('update')
    if (!application) return false

    await tx.insert(wlApplicationPayments).values({ ...payment, applicationId, status: 'success', paidAt: sql`NOW()` })
    await tx.update(wlProjectApplications)
        .set({ ...fees, paymentStatus: 'paid', updatedAt: sql`NOW()` })
        .where(eq(wlProjectApplications.applicationId, applicationId))
    return true
})

module.exports = {
    findTalent,
    findProjectForApplication,
    findApplication,
    listFiles,
    createDraft,
    updateDraft,
    saveFiles,
    removeFile,
    submitApplication,
    findPlatformFee,
    findPayment,
    findLastUpiId,
    payApplication,
}
