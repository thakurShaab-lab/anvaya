const bcrypt = require('bcryptjs')
const crypto = require('crypto')
const fs = require('fs/promises')
const path = require('path')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { generateToken, verifyToken } = require('../../config/jwtToken')
const logger = require('../../utils/logger')
const { fieldLabel, withFieldName, sendValidationError } = require('../../utils/validationError')
const env = require('../../config/env')
const { verifySocialToken } = require('../../services/socialAuth')
const { generateOtp, hashOtp, isOtpMatch } = require('../../services/otp')
const registerModel = require('../../models/talent/register.model')
const { profileStepsDone, progressData } = require('../../utils/registrationProgress')
const { FILE_FIELDS, checkOrganizationFiles, saveOrganizationFiles, removeFiles } = require('../../utils/organizationFiles')
const {
    profileSchema, cleanText, parseRegisterForm, verifyOtpSchema, resendOtpSchema,
} = require('./register.validation')

const PROVIDER_NAMES = { google: 'Google', apple: 'Apple' }

const otpForResponse = (otp) => (env.nodeEnv !== 'production' ? { otp } : {})

const splitFullName = (fullName) => {
    const words = fullName.trim().split(/\s+/)
    return {
        firstName: words[0].slice(0, 50),
        lastName: words.slice(1).join(' ').slice(0, 50),
    }
}

const emailExistsMessage = (customer) => {
    const methods = []
    if (customer.hasPassword) methods.push('email and password')
    if (customer.googleId) methods.push('Google')
    if (customer.appleId) methods.push('Apple')

    if (!methods.length) return 'An account with this email already exists. Please log in.'
    return `An account with this email already exists. Please log in with ${methods.join(' or ')}.`
}

// Organization (customer type 2) registration: description -> wl_customers.biography,
// address -> wl_customers_address_book, website -> wl_portfolio.website_link
const organizationDetails = (body) => ({
    biography: body.description || '',
    address: body.address || null,
    website: body.website || null,
})

const customerData = (customerId, customer) => ({
    customer_id: customerId,
    customer_type: Number(customer.customerType),
    first_name: customer.firstName,
    last_name: customer.lastName,
    organization_name: customer.organizationName,
    email: customer.email,
    mobile_number: customer.mobileNumber,
    is_mobile_verified: Boolean(customer.isMobileVerified),
    verification_status: customer.verificationStatus,
})

// Organizations stay inactive (status '0', verification pending) until they are activated by the admin.
// Talent registering with email / password is inactive until the mobile OTP is verified (verify-otp sets status '1');
// Google / Apple talent registrations have no OTP step, so they are active at once.
const accountStatus = (body, needsOtp) => {
    if (body.customer_type === '2') return { status: '0', verificationStatus: 'pending' }
    return { status: needsOtp ? '0' : '1', verificationStatus: null }
}

// Organizations get no OTP and no login token (the account is inactive until the admin activates it).
// The response keeps the same structure for both customer types; those values are null for organizations.
const ORGANIZATION_PENDING_MESSAGE = 'Registration submitted successfully. Your account will be activated after verification.'

// Talent only: a new account has no profile steps done yet (organizations: no keys)
const newRegistrationProgress = (customer) => (customer.customerType === '1' ? progressData({ completedSteps: '' }) : {})

const sendSuccess = (res, customerId, customer) => {
    const isOrganization = customer.customerType === '2'
    return res.status(201).json({
        success: true,
        message: isOrganization ? ORGANIZATION_PENDING_MESSAGE : 'Account created successfully',
        data: {
            token: isOrganization ? null : generateToken(customerId),
            customer: customerData(customerId, customer),
            ...newRegistrationProgress(customer),
        },
    })
}

// Organization logo / documents: written only after all checks passed; removed again if saving the account fails
const saveUploads = async (uploads, customer) => {
    if (!uploads) return []
    const saved = await saveOrganizationFiles(uploads)
    customer.profileImage = saved.profileImage
    customer.documents = saved.documents
    return saved.paths
}

const sendError = (res, status, message, field = null) => {
    return res.status(status).json({ success: false, message, field })
}

const handleServerError = (res, error) => {
    const dbError = error.cause || error

    if (dbError.code === 'ER_DUP_ENTRY') {
        if (dbError.message.includes('uq_customer_mobile')) {
            return sendError(res, 409, 'An account with this mobile number already exists', 'mobile_number')
        }
        if (dbError.message.includes('uq_customer_email')) {
            return sendError(res, 409, 'An account with this email already exists', 'email')
        }
        if (dbError.message.includes('uq_customer_app_id')) {
            return sendError(res, 409, 'An account with this app ID already exists', 'app_id')
        }
        if (dbError.message.includes('uq_customer_device_id')) {
            return sendError(res, 409, 'An account is already registered on this device', 'device_id')
        }
        return sendError(res, 409, 'This account is already registered. Please log in.')
    }

    logger.error('Registration failed', { code: dbError.code, message: dbError.message })

    const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
    if (dbUnavailable) {
        return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
    }

    return sendError(res, 500, 'Something went wrong. Please try again later.')
}

const registerWithEmail = async (req, res, body, uploads) => {
    const mobileNumber = body.country_code === '+91'
        ? `+91 ${body.mobile_number.slice(0, 5)} ${body.mobile_number.slice(5)}`
        : `${body.country_code} ${body.mobile_number}`

    let savedPaths = []

    try {
        const existingEmail = await registerModel.findCustomerByEmail(body.email)
        if (existingEmail) return sendError(res, 409, emailExistsMessage(existingEmail), 'email')

        const existingMobile = await registerModel.findCustomerByMobile(mobileNumber)
        if (existingMobile) return sendError(res, 409, 'An account with this mobile number already exists', 'mobile_number')

        const existingAppId = await registerModel.findCustomerByAppId(body.app_id)
        if (existingAppId) return sendError(res, 409, 'An account with this app ID already exists', 'app_id')

        const existingDevice = await registerModel.findCustomerByDeviceId(body.device_id)
        if (existingDevice) return sendError(res, 409, 'An account is already registered on this device', 'device_id')

        const { firstName, lastName } = splitFullName(body.full_name)
        // OTP verification is only for talent; organizations are saved inactive without an OTP
        const isTalent = body.customer_type === '1'
        const otp = isTalent ? generateOtp() : null

        const customer = {
            customerType: body.customer_type,
            firstName,
            lastName,
            organizationName: body.organization_name || null,
            ...organizationDetails(body),
            email: body.email,
            mobileNumber,
            password: await bcrypt.hash(body.password, 12),
            googleId: null,
            appleId: null,
            appId: body.app_id,
            deviceId: body.device_id,
            mobileOtp: otp ? hashOtp(otp) : null,
            isMobileVerified: false,
            ...accountStatus(body, isTalent),
            ipAddress: (req.ip || '').slice(0, 45),
        }

        savedPaths = await saveUploads(uploads, customer)
        const customerId = await registerModel.createCustomer(customer)
        logger.info('Customer registered', { customerId, customerType: customer.customerType, method: 'email' })

        return res.status(201).json({
            success: true,
            message: isTalent ? 'Please verify the OTP sent on the provided mobile number.' : ORGANIZATION_PENDING_MESSAGE,
            data: {
                customer: customerData(customerId, customer),
                ...newRegistrationProgress(customer),
                otp_expires_in_minutes: isTalent ? registerModel.OTP_EXPIRY_MINUTES : null,
                ...(otp ? otpForResponse(otp) : {}),
            },
        })
    } catch (error) {
        await removeFiles(savedPaths)
        return handleServerError(res, error)
    }
}

const registerWithSocial = async (req, res, body, uploads) => {
    const providerName = PROVIDER_NAMES[body.provider]
    let savedPaths = []

    try {
        const socialUser = await verifySocialToken(body.provider, body.id_token)
        if (!socialUser) {
            return sendError(res, 401, `Invalid or expired ${providerName} token`, 'id_token')
        }
        if (!socialUser.emailVerified) {
            return sendError(res, 422, `Your ${providerName} account email is not verified`, 'id_token')
        }

        const existingSocial = body.provider === 'google'
            ? await registerModel.findCustomerByGoogleId(socialUser.socialId)
            : await registerModel.findCustomerByAppleId(socialUser.socialId)
        if (existingSocial) {
            return sendError(res, 409, `This ${providerName} account is already registered. Please log in with ${providerName}.`)
        }

        const existingEmail = await registerModel.findCustomerByEmail(socialUser.email)
        if (existingEmail) return sendError(res, 409, emailExistsMessage(existingEmail), 'email')

        const existingAppId = await registerModel.findCustomerByAppId(body.app_id)
        if (existingAppId) return sendError(res, 409, 'An account with this app ID already exists', 'app_id')

        const existingDevice = await registerModel.findCustomerByDeviceId(body.device_id)
        if (existingDevice) return sendError(res, 409, 'An account is already registered on this device', 'device_id')

        const fullName = body.full_name || cleanText(socialUser.name)
        if (!fullName) return sendError(res, 422, 'Full name is required.', 'full_name')

        const { firstName, lastName } = splitFullName(fullName)

        const customer = {
            customerType: body.customer_type,
            firstName,
            lastName,
            organizationName: body.organization_name || null,
            ...organizationDetails(body),
            email: socialUser.email,
            mobileNumber: null,
            password: '',
            googleId: body.provider === 'google' ? socialUser.socialId : null,
            appleId: body.provider === 'apple' ? socialUser.socialId : null,
            appId: body.app_id,
            deviceId: body.device_id,
            mobileOtp: null,
            isMobileVerified: false,
            ...accountStatus(body, false),
            ipAddress: (req.ip || '').slice(0, 45),
        }

        savedPaths = await saveUploads(uploads, customer)
        const customerId = await registerModel.createCustomer(customer)
        logger.info('Customer registered', { customerId, customerType: customer.customerType, method: body.provider })

        return sendSuccess(res, customerId, customer)
    } catch (error) {
        await removeFiles(savedPaths)
        return handleServerError(res, error)
    }
}

const register = async (req, res) => {
    const result = parseRegisterForm(req.body ?? {})
    if (!result.success) return sendValidationError(res, result.error)

    // Logo and documents can be uploaded only by organizations (customer type 2); all optional
    const sentFields = FILE_FIELDS.filter((field) => req.files?.[field]?.length)
    let uploads = null
    if (sentFields.length) {
        if (result.data.customer_type !== '2') {
            return sendError(res, 400, 'Files can be uploaded only for organization registration', sentFields[0])
        }
        const checked = await checkOrganizationFiles(req.files)
        if (checked.error) return sendError(res, 400, checked.error.message, checked.error.field)
        uploads = checked
    }

    return result.isSocial
        ? registerWithSocial(req, res, result.data, uploads)
        : registerWithEmail(req, res, result.data, uploads)
}

const findUnverifiedCustomer = async (res, body) => {
    const customer = await registerModel.findCustomerForOtp(body.customer_id)
    if (!customer) {
        sendError(res, 404, 'Account not found', 'customer_id')
        return null
    }
    if (customer.customerType !== '1') {
        sendError(res, 403, 'OTP verification here is only for talent / artist accounts', 'customer_id')
        return null
    }
    if (customer.appId !== body.app_id) {
        sendError(res, 403, 'App ID does not match the registered account', 'app_id')
        return null
    }
    if (customer.deviceId !== body.device_id) {
        sendError(res, 403, 'Device ID does not match the registered device', 'device_id')
        return null
    }
    if (customer.isMobileVerified) {
        sendError(res, 409, 'Mobile number is already verified. Please log in.', 'customer_id')
        return null
    }
    if (!customer.mobileNumber) {
        sendError(res, 400, 'This account has no mobile number to verify', 'customer_id')
        return null
    }
    return customer
}

const verifyOtp = async (req, res) => {
    const result = verifyOtpSchema.safeParse(req.body ?? {})
    if (!result.success) return sendValidationError(res, result.error)

    const { customer_id: customerId, otp } = result.data

    try {
        const customer = await findUnverifiedCustomer(res, result.data)
        if (!customer) return

        if (!customer.mobileOtp || !customer.otpActive) {
            return sendError(res, 410, 'OTP has expired. Please request a new OTP.', 'otp')
        }

        const attemptAllowed = await registerModel.useOtpAttempt(customerId)
        if (!attemptAllowed) {
            return sendError(res, 429, 'Too many wrong attempts. Please request a new OTP.', 'otp')
        }

        if (!isOtpMatch(otp, customer.mobileOtp)) {
            return sendError(res, 400, 'Invalid OTP', 'otp')
        }

        await registerModel.markMobileVerified(customerId)
        logger.info('Mobile number verified', { customerId })

        return res.status(200).json({
            success: true,
            message: 'Mobile number verified successfully',
            data: {
                token: generateToken(customerId),
                customer: customerData(customerId, { ...customer, isMobileVerified: true }),
                // Next: registration fee screen (optional), then profile step 1
                ...progressData(await registerModel.findRegistrationProgress(customerId)),
            },
        })
    } catch (error) {
        return handleServerError(res, error)
    }
}

const resendOtp = async (req, res) => {
    const result = resendOtpSchema.safeParse(req.body ?? {})
    if (!result.success) return sendValidationError(res, result.error)

    const { customer_id: customerId } = result.data

    try {
        const customer = await findUnverifiedCustomer(res, result.data)
        if (!customer) return

        const otp = generateOtp()
        await registerModel.saveMobileOtp(customerId, hashOtp(otp))
        logger.info('Mobile OTP resent', { customerId })

        return res.status(200).json({
            success: true,
            message: 'Please verify the OTP sent on the provided mobile number.',
            data: {
                otp_expires_in_minutes: registerModel.OTP_EXPIRY_MINUTES,
                ...otpForResponse(otp),
            },
        })
    } catch (error) {
        return handleServerError(res, error)
    }
}

const sendBadRequest = (res, error) => {
    const issue = error.issues[0]
    const field = issue.path.length ? issue.path.join('.') : null
    return res.status(400).json({
        success: false,
        message: field ? withFieldName(fieldLabel(issue.path), issue.message) : issue.message,
        field,
    })
}

const tokenCustomerId = (req) => {
    const [scheme, token] = (req.headers.authorization || '').split(' ')
    if (scheme !== 'Bearer' || !token) return null
    const payload = verifyToken(token)
    return Number.isInteger(payload?.id) ? payload.id : null
}

const joinIds = (ids) => (ids.length ? ids.join(',') : null)

const PROFILE_IMAGE_DIR = 'customers'
const profileImagePath = (filename) => path.join(env.uploadDir, PROFILE_IMAGE_DIR, filename)

const detectImageType = (buffer) => {
    if (!buffer || buffer.length < 12) return null
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
    if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
    if (buffer.toString('ascii', 4, 8) === 'ftyp'
        && ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heim', 'heis'].includes(buffer.toString('ascii', 8, 12))) return 'heic'
    return null
}

const saveProfileImage = async (buffer, extension) => {
    const filename = `${crypto.randomBytes(16).toString('hex')}.${extension}`
    await fs.mkdir(path.join(env.uploadDir, PROFILE_IMAGE_DIR), { recursive: true })
    await fs.writeFile(profileImagePath(filename), buffer, { flag: 'wx' })
    return filename
}

const deleteProfileImage = async (filename) => {
    if (!filename || /^https?:\/\//i.test(filename) || path.basename(filename) !== filename) return

    try {
        await fs.unlink(profileImagePath(filename))
    } catch (error) {
        if (error.code !== 'ENOENT') logger.warn('Could not delete profile image', { code: error.code })
    }
}

const invalidSelection = async (master, ids, label) => {
    const active = await registerModel.findActiveIds(master, ids)
    const invalid = ids.filter((id) => !active.includes(id))
    return invalid.length ? `Invalid ${label}: ${invalid.join(', ')}` : null
}

const saveTalentProfile = async (req, res) => {
    const result = profileSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const body = result.data
    const customerId = body.customer_id

    const imageType = req.file ? detectImageType(req.file.buffer) : null
    if (req.file && !imageType) {
        return sendError(res, 400, 'Profile image must be a valid JPG, PNG, WEBP or HEIC image', 'profile_image')
    }

    let newImage = null

    try {
        const customer = await registerModel.findCustomerForProfile(customerId)
        if (!customer) return sendError(res, 404, 'Account not found', 'customer_id')
        if (customer.customerType !== '1') {
            return sendError(res, 403, 'This profile is only for talent / artist accounts', 'customer_id')
        }
        if (customer.status !== '1') return sendError(res, 403, 'Your account is inactive. Please contact support.')

        const portfolio = await registerModel.findPortfolio(customerId)
        if (portfolio) {
            const tokenId = tokenCustomerId(req)
            if (!tokenId) return sendError(res, 401, 'Please log in to update your profile')
            if (tokenId !== customerId) return sendError(res, 401, 'You can only update your own profile', 'customer_id')
        }

        for (const [master, field, label] of [
            ['categories', 'talent_category', 'talent category'],
            ['languages', 'languages', 'language'],
            ['specializations', 'specializations', 'specialization'],
        ]) {
            if (body[field] === undefined) continue
            const message = await invalidSelection(master, body[field], label)
            if (message) return sendError(res, 400, message, field)
        }
        if (body.experience_level) {
            const message = await invalidSelection('experience', [body.experience_level], 'experience level')
            if (message) return sendError(res, 400, message, 'experience_level')
        }

        const categories = body.talent_category ?? registerModel.splitIds(portfolio?.skillCatId)
        let skills = body.talent_skills

        if (skills !== undefined) {
            const skillCategory = new Map((await registerModel.findActiveSkills(skills)).map((row) => [row.skillId, row.categoryId]))
            const unknown = skills.filter((id) => !skillCategory.has(id))
            if (unknown.length) return sendError(res, 400, `Invalid talent skill: ${unknown.join(', ')}`, 'talent_skills')
            if (!categories.length) return sendError(res, 400, 'Select a talent category before choosing skills', 'talent_skills')

            const outside = skills.filter((id) => !categories.includes(skillCategory.get(id)))
            if (outside.length) {
                return sendError(res, 400, `Talent skills ${outside.join(', ')} do not belong to the selected talent categories`, 'talent_skills')
            }
        } else if (body.talent_category !== undefined && portfolio?.skillId) {
            const saved = registerModel.splitIds(portfolio.skillId)
            const skillCategory = new Map((await registerModel.findActiveSkills(saved)).map((row) => [row.skillId, row.categoryId]))
            skills = saved.filter((id) => categories.includes(skillCategory.get(id)))
        }


        const customerFields = {}
        if (body.name !== undefined) Object.assign(customerFields, splitFullName(body.name))
        if (body.date_of_birth !== undefined) customerFields.dateOfBirth = body.date_of_birth
        if (body.gender !== undefined) customerFields.gender = body.gender
        if (body.biography !== undefined) customerFields.biography = body.biography

        const addressData = {}
        for (const field of ['address', 'city', 'state', 'zipcode', 'country']) {
            if (body[field] !== undefined) addressData[field] = body[field]
        }

        const portfolioData = {}
        if (body.talent_category !== undefined) portfolioData.skillCatId = joinIds(body.talent_category)
        if (skills !== undefined) portfolioData.skillId = joinIds(skills)
        if (body.experience_level !== undefined) portfolioData.experience = String(body.experience_level)
        if (body.languages !== undefined) portfolioData.languages = joinIds(body.languages)
        if (body.specializations !== undefined) portfolioData.specialization = joinIds(body.specializations)

        if (imageType) {
            newImage = await saveProfileImage(req.file.buffer, imageType)
            customerFields.profileImage = newImage
        }

        await registerModel.saveProfile(customer, { customerData: customerFields, addressData, portfolioData }, Boolean(portfolio))

        if (newImage && customer.profileImage && customer.profileImage !== newImage) {
            await deleteProfileImage(customer.profileImage)
        }
        logger.info('Talent profile saved', { customerId, created: !portfolio, image: Boolean(newImage) })

        const saved = await registerModel.findProfile(customerId)
        // Steps 1-3 follow what is saved now; step 4 (portfolio media) is kept as it was
        const progress = await registerModel.updateCompletedSteps(customerId, (steps) => [
            ...steps.filter((step) => step === 4),
            ...profileStepsDone(saved),
        ])

        return res.status(200).json({
            success: true,
            message: portfolio ? 'Profile updated successfully' : 'Profile created successfully',
            data: {
                customer_id: customerId,
                name: [saved.firstName, saved.lastName].filter(Boolean).join(' '),
                first_name: saved.firstName,
                last_name: saved.lastName,
                profile_image: saved.profileImage || null,
                profile_image_url: await resolveImageUrl(req, PROFILE_IMAGE_DIR, saved.profileImage),
                date_of_birth: saved.dateOfBirth || null,
                gender: saved.gender || null,
                biography: saved.biography || '',
                address: saved.address,
                talent_category: saved.talentCategories,
                talent_skills: saved.talentSkills,
                experience_level: saved.experienceLevel,
                languages: saved.languages,
                specializations: saved.specializations,
                ...progressData(progress),
            },
        })
    } catch (error) {
        if (newImage) await deleteProfileImage(newImage)

        if (error instanceof registerModel.PortfolioExistsError) {
            return sendError(res, 401, 'Please log in to update your profile')
        }
        return handleServerError(res, error)
    }
}

module.exports = { register, verifyOtp, resendOtp, saveTalentProfile }