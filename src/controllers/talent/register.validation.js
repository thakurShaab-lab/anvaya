const { z } = require('zod')
const { filterXSS } = require('xss')
const { FILE_FIELDS } = require('../../utils/organizationFiles')

const cleanText = (value) => filterXSS(value, {
    whiteList: {},
    stripIgnoreTag: true,
    stripIgnoreTagBody: ['script', 'style'],
}).trim()

const customerType = z.preprocess(
    (value) => (typeof value === 'number' ? String(value) : value === '' ? undefined : value),
    z.enum(['1', '2'], {
        error: (issue) => (issue.input === undefined
            ? 'Customer type is required.'
            : 'Customer type must be 1 (talent / artist) or 2 (organization)'),
    })
)

// app_id and device_id: the same rule for both. Any characters the app sends (IDs and push tokens can contain
// / + = and spaces), up to 255, except invisible control characters; a number is accepted as text.
const deviceValue = (label) => z.preprocess(
    (value) => (typeof value === 'number' ? String(value) : value),
    z.string({ error: `${label} is required.` }).trim()
        .min(1, `${label} is required.`)
        .max(255, `${label} must be at most 255 characters`)
        .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), `${label} contains invalid characters`)
)
const deviceId = deviceValue('Device ID')
const appId = deviceValue('App ID')

const fullName = z.string()
    .transform(cleanText)
    .pipe(z.string()
        .min(2)
        .max(100)
        .regex(/^[\p{L}\p{M} .'-]+$/u, 'Full name can contain only letters, spaces, dots, apostrophes and hyphens'))

const organizationName = z.string()
    .transform(cleanText)
    .pipe(z.string().min(2).max(150))

const optional = (schema) => z.preprocess((value) => (value === '' ? undefined : value), schema.optional())

const FORM_FIELDS = [
    'app_id', 'device_id', 'customer_type', 'full_name', 'country_code', 'mobile_number',
    'email', 'password', 'confirm_password', 'id_token', 'provider', 'organization_name',
]
// Organization (customer type 2) fields from the "Register Organization" screen. Optional in the form, so the
// talent app can leave them out; for talent they must be empty.
const ORGANIZATION_FIELDS = ['address', 'website', 'description']

const registerFormSchema = z.strictObject({
    ...Object.fromEntries(FORM_FIELDS.map((field) => [field, z.string()])),
    country_code: z.string().optional(), // may be left out; empty = +91

    ...Object.fromEntries(ORGANIZATION_FIELDS.map((field) => [field, z.string().optional()])),

    // logo / registration_document / verification_document are files (req.files). Sent as an empty text field
    // (e.g. talent registration, or no file chosen) they are ignored.
    ...Object.fromEntries(FILE_FIELDS.map((field) => [field, z.string().trim().max(0, 'Must be uploaded as a file').optional()])),
})

const organizationAddress = z.string()
    .transform(cleanText)
    .pipe(z.string().min(5, 'Address is too short').max(255))

const website = z.string().trim().max(255).transform((value, ctx) => {
    // Loaded here to avoid a circular require (socialLinks.controller uses this file)
    const { toUrl } = require('./socialLinks.controller')
    const url = toUrl(value)
    if (!url || url.length > 255) {
        ctx.addIssue({ code: 'custom', message: 'Enter a valid website link, e.g. yourname.org' })
        return z.NEVER
    }
    return url
})

const description = z.string()
    .transform(cleanText)
    .pipe(z.string().max(1000, 'Description must be 1000 characters or fewer'))

const organizationFields = {
    address: optional(organizationAddress),
    website: optional(website),
    description: optional(description),
}

// Organization name and address are required for organizations; the organization-only fields stay empty for talent
const checkOrganizationFields = (data, ctx) => {
    if (data.customer_type === '2') {
        if (!data.organization_name) {
            ctx.addIssue({ code: 'custom', path: ['organization_name'], message: 'Organization name is required.' })
        }
        if (!data.address) ctx.addIssue({ code: 'custom', path: ['address'], message: 'Address is required.' })
        return
    }
    for (const field of ORGANIZATION_FIELDS) {
        if (data[field] !== undefined) {
            ctx.addIssue({ code: 'custom', path: [field], message: 'This field is only for organization registration' })
        }
    }
}

const manualRegisterSchema = z.object({
    customer_type: customerType,
    full_name: fullName,
    organization_name: optional(organizationName),
    // Optional: not sent or empty = India (+91)
    country_code: z.preprocess(
        (value) => (value === undefined || (typeof value === 'string' && value.trim() === '') ? '+91' : value),
        z.string().trim().regex(/^\+[1-9]\d{0,3}$/, 'Enter a valid country code, e.g. +91')
    ),
    mobile_number: z.string().transform((value) => value.replace(/[\s-]/g, '')),
    email: z.string().trim().toLowerCase().pipe(z.email().max(120)),
    password: z.string()
        .min(8)
        .max(64)
        .regex(/[A-Za-z]/, 'Password must contain at least one letter')
        .regex(/\d/, 'Password must contain at least one number'),
    confirm_password: z.string(),
    app_id: appId,
    device_id: deviceId,
    ...organizationFields,
}).superRefine((data, ctx) => {
    checkOrganizationFields(data, ctx)

    const validMobile = data.country_code === '+91'
        ? /^[6-9]\d{9}$/.test(data.mobile_number)
        : /^\d{6,14}$/.test(data.mobile_number)
    if (!validMobile) {
        ctx.addIssue({ code: 'custom', path: ['mobile_number'], message: 'Enter a valid mobile number' })
    }

    if (data.password !== data.confirm_password) {
        ctx.addIssue({ code: 'custom', path: ['confirm_password'], message: "Passwords don't match" })
    }
})

const socialRegisterSchema = z.object({
    provider: z.enum(['google', 'apple'], { error: 'Provider must be google or apple' }),
    id_token: z.string().min(1, 'Identity token is required.').max(10000),
    customer_type: customerType,
    full_name: optional(fullName),
    organization_name: optional(organizationName),
    password: z.string().max(0, 'Password must be empty for Google / Apple registration'),
    confirm_password: z.string().max(0, 'Confirm password must be empty for Google / Apple registration'),
    app_id: appId,
    device_id: deviceId,
    ...organizationFields,
}).superRefine(checkOrganizationFields)

const parseRegisterForm = (body) => {
    const form = registerFormSchema.safeParse(body)
    if (!form.success) return form

    const fields = { ...form.data }
    for (const field of FILE_FIELDS) delete fields[field]

    const isSocial = fields.provider !== '' || fields.id_token !== ''
    const result = (isSocial ? socialRegisterSchema : manualRegisterSchema).safeParse(fields)
    return { ...result, isSocial }
}

const customerId = z.preprocess(
    (value) => (typeof value === 'number' ? String(value) : value),
    z.string().trim().regex(/^[1-9]\d{0,9}$/, 'Enter a valid customer ID').transform(Number)
)

const verifyOtpSchema = z.strictObject({
    customer_id: customerId,
    otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be 6 digits'),
    app_id: appId,
    device_id: deviceId,
})

const resendOtpSchema = z.strictObject({
    customer_id: customerId,
    app_id: appId,
    device_id: deviceId,
})

const ID_PATTERN = /^[1-9]\d{0,9}$/

const skipEmpty = (schema) => z.preprocess(
    (value) => {
        if (typeof value === 'number') return String(value)
        return typeof value === 'string' && value.trim() === '' ? undefined : value
    },
    schema.optional()
)

const profileText = (max) => skipEmpty(
    z.string().transform((value) => cleanText(value) || undefined).pipe(z.string().max(max).optional())
)

const idList = (label) => skipEmpty(z.string().trim().transform((value, ctx) => {
    const parts = value.split(',').map((part) => part.trim())
    if (!parts.every((part) => ID_PATTERN.test(part))) {
        ctx.addIssue({ code: 'custom', message: `${label} must be comma-separated IDs, e.g. 1,2,5` })
        return z.NEVER
    }
    const ids = [...new Set(parts.map(Number))]
    if (ids.join(',').length > 255) {
        ctx.addIssue({ code: 'custom', message: `Too many ${label.toLowerCase()} selected` })
        return z.NEVER
    }
    return ids
}))

const isPastDate = (value) => {
    const date = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(date.getTime())
        && date.toISOString().slice(0, 10) === value
        && date.getUTCFullYear() >= 1900
        && date < new Date()
}

const profileSchema = z.strictObject({
    customer_id: customerId,
    app_id: appId,
    device_id: deviceId,

    profile_image: skipEmpty(z.never({ error: 'Profile image must be uploaded as a file' })),

    // Optional: first word = first name, the rest = last name (same rules as full_name at sign up)
    name: skipEmpty(z.string()
        .transform(cleanText)
        .pipe(z.string()
            .min(2, 'Name must be at least 2 characters')
            .max(100, 'Name must be 100 characters or less')
            .regex(/^[\p{L}\p{M} .'-]+$/u, 'Name can contain only letters, spaces, dots, apostrophes and hyphens'))),

    date_of_birth: skipEmpty(z.string().trim()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth must be in YYYY-MM-DD format')
        .refine(isPastDate, 'Enter a valid date of birth')),
    gender: skipEmpty(z.string().trim().toLowerCase()
        .pipe(z.enum(['female', 'male', 'other'], { error: 'Gender must be female, male or other' }))),
    biography: profileText(250),

    address: profileText(255),
    city: profileText(100),
    state: profileText(100),
    country: profileText(100),
    zipcode: skipEmpty(z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 -]{2,9}$/, 'Enter a valid zip / PIN code')),

    talent_category: idList('Talent categories'),
    talent_skills: idList('Talent skills'),
    experience_level: skipEmpty(z.string().trim()
        .regex(ID_PATTERN, 'Experience level must be a single ID, e.g. 2')
        .transform(Number)),
    languages: idList('Languages'),
    specializations: idList('Specializations'),
})

module.exports = {
    appId,
    deviceId,
    idList,
    profileSchema,
    cleanText,
    parseRegisterForm,
    verifyOtpSchema,
    resendOtpSchema,
}