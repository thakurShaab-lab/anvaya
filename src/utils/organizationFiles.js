const crypto = require('crypto')
const fs = require('fs/promises')
const path = require('path')
const sharp = require('sharp')
const env = require('../config/env')
const logger = require('./logger')

// Organization registration files: logo (saved like a profile image) and documents
const LOGO_DIR = 'customers'
const DOCUMENT_DIR = 'customer_documents'
const LOGO_MIN_PX = 400
const LOGO_MAX_MB = 5
const DOCUMENT_MAX_MB = 10

// Form field -> wl_customer_documents.document_type
const DOCUMENT_FIELDS = {
    registration_document: 'registration',
    verification_document: 'verification',
}
const FILE_FIELDS = ['logo', ...Object.keys(DOCUMENT_FIELDS)]

const DOCUMENT_TYPES_TEXT = 'PDF, Word (DOC, DOCX), Excel (XLS, XLSX), CSV, JPG, PNG or WEBP'

// Real file type from the content (the name / mime type sent by the client is not trusted)
const detectImageType = (buffer) => {
    if (buffer.length < 12) return null
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
    if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
    return null
}

const detectDocumentType = (buffer, originalName) => {
    const extension = path.extname(originalName || '').slice(1).toLowerCase()
    if (buffer.length < 8) return null

    if (buffer.toString('ascii', 0, 5) === '%PDF-') return 'pdf'

    const image = detectImageType(buffer)
    if (image) return image

    // DOCX / XLSX are ZIP files with a Word / Excel part inside
    if (buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
        if (extension === 'docx' && buffer.includes('word/')) return 'docx'
        if (extension === 'xlsx' && buffer.includes('xl/')) return 'xlsx'
        return null
    }

    // DOC / XLS are older Office (OLE) files
    if (buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
        return ['doc', 'xls'].includes(extension) ? extension : null
    }

    // CSV: plain text without binary bytes
    if (extension === 'csv' && !buffer.includes(0)) return 'csv'

    return null
}

const fileError = (field, message) => ({ field, message })

// req.files from multer .fields() -> { logo, documents } after checking every file, or { error }
const checkOrganizationFiles = async (files = {}) => {
    const logoFile = files.logo?.[0]
    let logo = null

    if (logoFile) {
        if (logoFile.size > LOGO_MAX_MB * 1024 * 1024) return { error: fileError('logo', `Logo must be ${LOGO_MAX_MB} MB or smaller`) }
        const extension = detectImageType(logoFile.buffer)
        if (!extension) return { error: fileError('logo', 'Logo must be a valid PNG, JPG or WEBP image') }

        const { width, height } = await sharp(logoFile.buffer).metadata().catch(() => ({}))
        if (!width || !height) return { error: fileError('logo', 'Logo must be a valid PNG, JPG or WEBP image') }
        if (width < LOGO_MIN_PX || height < LOGO_MIN_PX) {
            return { error: fileError('logo', `Logo must be at least ${LOGO_MIN_PX}x${LOGO_MIN_PX} px`) }
        }
        logo = { buffer: logoFile.buffer, extension }
    }

    const documents = []
    for (const [field, documentType] of Object.entries(DOCUMENT_FIELDS)) {
        const file = files[field]?.[0]
        if (!file) continue

        if (file.size > DOCUMENT_MAX_MB * 1024 * 1024) {
            return { error: fileError(field, `Each document must be ${DOCUMENT_MAX_MB} MB or smaller`) }
        }
        const extension = detectDocumentType(file.buffer, file.originalname)
        if (!extension) return { error: fileError(field, `Document must be a valid ${DOCUMENT_TYPES_TEXT} file`) }

        documents.push({
            buffer: file.buffer,
            extension,
            documentType,
            // Shown in the app (e.g. "trust_deed.pdf"); only the base name, without control characters
            originalName: path.basename(file.originalname || '').replace(/[\u0000-\u001f<>"\\]/g, '').slice(0, 255),
            fileSize: file.size,
        })
    }

    return { logo, documents }
}

const writeFile = async (dir, buffer, extension) => {
    const filename = `${crypto.randomBytes(16).toString('hex')}.${extension}`
    await fs.mkdir(path.join(env.uploadDir, dir), { recursive: true })
    await fs.writeFile(path.join(env.uploadDir, dir, filename), buffer, { flag: 'wx' })
    return { filename, filePath: path.join(env.uploadDir, dir, filename) }
}

// Writes the checked files; returns the logo file name, the document rows and the written paths (for cleanup)
const saveOrganizationFiles = async ({ logo, documents }) => {
    const paths = []
    try {
        let profileImage = null
        if (logo) {
            const saved = await writeFile(LOGO_DIR, logo.buffer, logo.extension)
            paths.push(saved.filePath)
            profileImage = saved.filename
        }

        const documentRows = []
        for (const document of documents) {
            const saved = await writeFile(DOCUMENT_DIR, document.buffer, document.extension)
            paths.push(saved.filePath)
            documentRows.push({
                documentType: document.documentType,
                fileName: saved.filename,
                originalName: document.originalName,
                fileSize: document.fileSize,
            })
        }

        return { profileImage, documents: documentRows, paths }
    } catch (error) {
        await removeFiles(paths)
        throw error
    }
}

const removeFiles = async (paths) => {
    await Promise.all(paths.map(async (filePath) => {
        try {
            await fs.unlink(filePath)
        } catch (error) {
            if (error.code !== 'ENOENT') logger.warn('Could not delete uploaded registration file', { code: error.code })
        }
    }))
}

module.exports = {
    DOCUMENT_DIR,
    DOCUMENT_FIELDS,
    FILE_FIELDS,
    LOGO_MAX_MB,
    DOCUMENT_MAX_MB,
    detectImageType,
    writeFile,
    checkOrganizationFiles,
    saveOrganizationFiles,
    removeFiles,
}
