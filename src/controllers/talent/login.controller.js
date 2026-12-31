const bcrypt = require('bcryptjs')
const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { generateToken } = require('../../config/jwtToken')
const { resolveImageUrl } = require('../../utils/mediaUrl')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { verifySocialToken } = require('../../services/socialAuth')
const { generateOtp, hashOtp, isOtpMatch } = require('../../services/otp')
const { appId, deviceId } = require('./register.validation')
const registerModel = require('../../models/talent/register.model')
const loginModel = require('../../models/talent/login.model')
const { PROFILE_STEPS, pendingSteps, progressData } = require('../../utils/registrationProgress')

const PROVIDER_NAMES = { google: 'Google', apple: 'Apple' }
const TOKEN_LIFETIME = { remember: { expiresIn: '30d', days: 30 }, session: { expiresIn: '1d', days: 1 } }

// The OTP is returned in the response outside production only (same as registration OTP)
const otpForResponse = (otp) => (env.nodeEnv !== 'production' ? { otp } : {})

const emptyToUndefined = (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value)

// Mobile with country code, or a 10-digit Indian number -> "+919876543210"
const toMobile = (value) => {
    const digits = value.replace(/[\s\-()]/g, '')
    if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`
    if (/^\+[1-9]\d{6,17}$/.test(digits)) return digits
    return null
}

// "Mobile / Email" field -> { email } or { mobile }
const emailOrMobile = z.string({ error: 'Mobile number or email is required' }).trim()
    .min(1, 'Mobile number or email is required')
    .max(120)
    .transform((value, ctx) => {
        if (value.includes('@')) {
            const email = value.toLowerCase()
            if (z.email().safeParse(email).success) return { email }
            ctx.addIssue({ code: 'custom', message: 'Enter a valid email address' })
            return z.NEVER
        }
        const mobile = toMobile(value)
        if (mobile) return { mobile }
        ctx.addIssue({ code: 'custom', message: 'Enter a valid email or mobile number (with country code, e.g. +91 9876543210)' })
        return z.NEVER
    })

const mobileOnly = z.string({ error: 'Mobile number is required' }).trim()
    .min(1, 'Mobile number is required')
    .transform((value, ctx) => {
        const mobile = toMobile(value)
        if (mobile) return { mobile }
        ctx.addIssue({ code: 'custom', message: 'Enter a valid mobile number (with country code, e.g. +91 9876543210)' })
        return z.NEVER
    })

// Fields not used by the chosen login_type may be left out or sent empty
const notUsed = (label) => z.preprocess(emptyToUndefined, z.undefined({ error: `${label} is not used for this login type. Send it empty.` }))

const rememberMe = z.preprocess(
    (value) => {
        const text = typeof value === 'string' ? value.trim().toLowerCase() : value
        if (text === undefined || text === '' || text === '0' || text === 'false' || text === false || text === 0) return false
        if (text === '1' || text === 'true' || text === true || text === 1) return true
        return text
    },
    z.boolean({ error: 'Remember me must be 1 or 0' })
)

const common = { app_id: appId, device_id: deviceId, remember_me: rememberMe }

const loginSchema = z.discriminatedUnion('login_type', [
    z.strictObject({
        ...common,
        login_type: z.literal('password'),
        email_or_mobile: emailOrMobile,
        password: z.string({ error: 'Password is required' }).min(1, 'Password is required').max(64, 'Invalid email / mobile or password'),
        otp: notUsed('OTP'),
        id_token: notUsed('ID token'),
    }),
    // Sends the OTP; it is checked with POST /login/verify-otp
    z.strictObject({
        ...common,
        login_type: z.literal('otp'),
        email_or_mobile: mobileOnly,
        password: notUsed('Password'),
        otp: notUsed('OTP'),
        id_token: notUsed('ID token'),
    }),
    ...['google', 'apple'].map((provider) => z.strictObject({
        ...common,
        login_type: z.literal(provider),
        id_token: z.string({ error: `${PROVIDER_NAMES[provider]} ID token is required` }).trim()
            .min(1, `${PROVIDER_NAMES[provider]} ID token is required`).max(5000),
        email_or_mobile: notUsed('Mobile / Email'),
        password: notUsed('Password'),
        otp: notUsed('OTP'),
    })),
], { error: 'Login type must be password, otp, google or apple' })

const resendOtpSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    mobile_number: mobileOnly,
})

const verifyOtpSchema = z.strictObject({
    ...common,
    mobile_number: mobileOnly,
    otp: z.string({ error: 'OTP is required' }).trim().regex(/^\d{6}$/, 'Enter the 6-digit OTP'),
})

// Every login error carries data.mobile_number: the mobile number the request was sent with, or the account's
// mobile number once the password / social token is verified (never from a wrong password, so it cannot be
// used to look up someone's number by email). Empty when not known.
const sendError = (res, status, message, field = null, data) => {
    return res.status(status).json({
        success: false,
        message,
        field,
        data: { mobile_number: res.locals.mobileNumber || '', ...data },
    })
}

const sendBadRequest = (res, error) => {
    const issue = error.issues[0]
    const field = issue.path.length ? issue.path.join('.') : null
    return sendError(res, 400, field ? withFieldName(fieldLabel(issue.path), issue.message) : issue.message, field)
}

const handleServerError = (res, error, action) => {
    const dbError = error.cause || error
    logger.error(`${action} failed`, { code: dbError.code, message: dbError.message })

    const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
    if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
    return sendError(res, 500, 'Something went wrong. Please try again later.')
}

const minutesText = (seconds) => {
    const minutes = Math.ceil(seconds / 60)
    return `${minutes} minute${minutes === 1 ? '' : 's'}`
}

// A talent who registered with email / password stays inactive (status '0') until the mobile OTP is verified
const awaitingOtp = (customer) => customer.customerType === '1' && customer.status === '0'
    && Boolean(customer.mobileNumber) && !customer.isMobileVerified

// Organizations (customer type 2) register inactive and can log in once the admin has activated the account
const ORGANIZATION_INACTIVE_MESSAGES = {
    pending: 'Your organization is under review. You can log in after it is approved.',
    rejected: 'Your organization verification was rejected. Please re-upload the documents.',
}

// Account checks shared by every login type (talent and organization); sends the error and returns false
// when not allowed. allowAwaitingOtp: let a talent who has not verified the mobile OTP yet through (the caller handles it).
const checkAccount = (res, customer, allowAwaitingOtp = false) => {
    if (!['1', '2'].includes(customer.customerType)) {
        sendError(res, 403, 'This login is only for talent / artist and organization accounts')
        return false
    }
    if (customer.status === '1' || (allowAwaitingOtp && awaitingOtp(customer))) return true
    if (customer.status === '2') {
        sendError(res, 403, 'This account has been deleted. Please contact support.')
        return false
    }

    const verificationStatus = customer.verificationStatus || 'pending'
    if (customer.customerType === '2' && ORGANIZATION_INACTIVE_MESSAGES[verificationStatus]) {
        // The app can show the Verification Status screen (POST /verification-status)
        sendError(res, 403, ORGANIZATION_INACTIVE_MESSAGES[verificationStatus], null, {
            customer_id: customer.customerId,
            customer_type: 2,
            verification_status: verificationStatus,
        })
        return false
    }
    sendError(res, 403, 'Your account is inactive. Please contact support.')
    return false
}

// Every successful login saves the app_id / device_id it was sent from on the account, so the other APIs
// (which check the account's app / device) work from the device the customer last logged in on
const sendLoginSuccess = async (req, res, customer, method, body, extra) => {
    const remember = body.remember_me
    await loginModel.recordLogin(customer.customerId, (req.ip || '').slice(0, 45), {
        ...extra,
        appId: body.app_id,
        deviceId: body.device_id,
    })
    logger.info('Customer logged in', { customerId: customer.customerId, method })

    const lifetime = remember ? TOKEN_LIFETIME.remember : TOKEN_LIFETIME.session
    const isMobileVerified = Boolean(extra?.isMobileVerified ?? customer.isMobileVerified)
    // Talent: current_step / next_step, so the app can resume the registration (organizations: no keys)
    const progress = customer.customerType === '1' ? await registerModel.findRegistrationProgress(customer.customerId) : null
    const pending = progress ? pendingSteps(progress.completedSteps) : []
    const pendingTitle = pending.length ? PROFILE_STEPS.find((item) => item.step === pending[0]).title : null

    return res.status(200).json({
        success: true,
        message: pendingTitle
            ? `Logged in successfully. Please complete your profile: step ${pending[0]} (${pendingTitle}) is pending.`
            : 'Logged in successfully',
        data: {
            mobile_number: customer.mobileNumber,
            token: generateToken(customer.customerId, lifetime.expiresIn),
            token_expires_in_days: lifetime.days,
            customer: {
                customer_id: customer.customerId,
                customer_type: Number(customer.customerType),
                first_name: customer.firstName,
                last_name: customer.lastName,
                organization_name: customer.organizationName,
                email: customer.email,
                mobile_number: customer.mobileNumber,
                is_mobile_verified: isMobileVerified,
                verification_status: customer.verificationStatus,
                is_fee_paid: customer.isFeePaid === '1',
                profile_image_url: await resolveImageUrl(req, 'customers', customer.profileImage),
            },
            ...(progress
                ? { ...progressData(progress), is_profile_completed: pending.length === 0, pending_steps: pending }
                : {}),
        },
    })
}

const loginWithPassword = async (req, res, body) => {
    const invalid = () => sendError(res, 401, 'Invalid email / mobile or password', 'password')

    const customer = await loginModel.findCustomerForLogin(body.email_or_mobile)
    if (!customer) return invalid()

    if (customer.blockedSeconds > 0) {
        return sendError(res, 429, `Too many wrong attempts. Please try again after ${minutesText(customer.blockedSeconds)} or log in with OTP.`, 'password')
    }

    if (!customer.password) {
        const providers = [customer.googleId && 'Google', customer.appleId && 'Apple'].filter(Boolean)
        return sendError(res, 400, providers.length
            ? `This account has no password. Please log in with ${providers.join(' or ')}, or use Forgot Password to set one.`
            : 'This account has no password. Please use Forgot Password to set one.', 'password')
    }

    if (!(await bcrypt.compare(body.password, customer.password))) {
        await loginModel.recordFailedLogin(customer.customerId)
        const left = loginModel.MAX_LOGIN_TRIES - (customer.loginTries + 1)
        if (left <= 0) {
            return sendError(res, 429, `Too many wrong attempts. Please try again after ${loginModel.BLOCK_MINUTES} minutes or log in with OTP.`, 'password')
        }
        return invalid()
    }

    res.locals.mobileNumber = customer.mobileNumber
    if (!checkAccount(res, customer, true)) return

    // Talent manual registrations must verify their mobile number first (verify-otp / resend-otp);
    // organizations have no OTP step. An OTP is sent here too (unless one was sent less than 30 seconds ago);
    // the app verifies it with POST /login/verify-otp, which activates the account and logs the talent in.
    if (customer.customerType === '1' && customer.mobileNumber && !customer.isMobileVerified) {
        const recentOtp = customer.mobileOtp && customer.otpResendWaitSeconds > 0
        const otp = recentOtp ? null : generateOtp()
        if (otp) {
            await registerModel.saveMobileOtp(customer.customerId, hashOtp(otp))
            logger.info('Login OTP sent for mobile verification', { customerId: customer.customerId })
        }

        return sendError(res, 403, otp
            ? 'Please verify your mobile number to continue. An OTP has been sent to your mobile number.'
            : 'Please verify your mobile number to continue. Use the OTP already sent to your mobile number.', 'mobile_number', {
            customer_id: customer.customerId,
            is_mobile_verified: false,
            otp_sent: Boolean(otp),
            otp_expires_in_minutes: registerModel.OTP_EXPIRY_MINUTES,
            resend_after_seconds: otp ? loginModel.OTP_RESEND_SECONDS : customer.otpResendWaitSeconds,
            ...(otp ? otpForResponse(otp) : {}),
        })
    }

    return sendLoginSuccess(req, res, customer, 'password', body)
}

// Creates a 6-digit OTP for the mobile number and saves it (hashed) in wl_customers.mobile_otp.
// Used by POST /login (login_type = otp) and POST /login/resend-otp.
const sendOtp = async (res, mobile, message) => {
    const customer = await loginModel.findCustomerForLogin(mobile)
    if (!customer) return sendError(res, 404, 'No account found with this mobile number', 'mobile_number')
    if (!checkAccount(res, customer, true)) return

    if (customer.mobileOtp && customer.otpResendWaitSeconds > 0) {
        return sendError(res, 429, `Please wait ${customer.otpResendWaitSeconds} seconds before requesting a new OTP.`, 'mobile_number', {
            resend_after_seconds: customer.otpResendWaitSeconds,
        })
    }

    const otp = generateOtp()
    await registerModel.saveMobileOtp(customer.customerId, hashOtp(otp))
    logger.info('Login OTP sent', { customerId: customer.customerId })

    return res.status(200).json({
        success: true,
        message,
        data: {
            mobile_number: customer.mobileNumber,
            otp_expires_in_minutes: registerModel.OTP_EXPIRY_MINUTES,
            resend_after_seconds: loginModel.OTP_RESEND_SECONDS,
            ...otpForResponse(otp),
        },
    })
}

const loginWithSocial = async (req, res, body) => {
    const provider = body.login_type
    const providerName = PROVIDER_NAMES[provider]

    const socialUser = await verifySocialToken(provider, body.id_token)
    if (!socialUser) return sendError(res, 401, `Invalid or expired ${providerName} token`, 'id_token')

    const customer = await loginModel.findCustomerForLogin(
        provider === 'google' ? { googleId: socialUser.socialId } : { appleId: socialUser.socialId }
    )
    if (!customer) {
        const byEmail = socialUser.email ? await loginModel.findCustomerForLogin({ email: socialUser.email }) : null
        return sendError(res, 404, byEmail
            ? `This ${providerName} account is not linked to your account. Please log in with your email / mobile.`
            : `No account found for this ${providerName} account. Please register first.`, 'id_token')
    }
    res.locals.mobileNumber = customer.mobileNumber
    if (!checkAccount(res, customer)) return

    return sendLoginSuccess(req, res, customer, provider, body)
}

// POST /login: login_type = password | otp | google | apple
const login = async (req, res) => {
    const result = loginSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const body = result.data
    res.locals.mobileNumber = body.email_or_mobile?.mobile

    try {
        if (body.login_type === 'password') return await loginWithPassword(req, res, body)
        if (body.login_type === 'otp') {
            return await sendOtp(res, body.email_or_mobile, 'OTP sent to your registered mobile number. Please verify it to log in.')
        }
        return await loginWithSocial(req, res, body)
    } catch (error) {
        return handleServerError(res, error, 'Login')
    }
}

// POST /login/verify-otp: checks the login OTP saved in mobile_otp and logs the talent / organization in
const verifyLoginOtp = async (req, res) => {
    const result = verifyOtpSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const body = result.data
    res.locals.mobileNumber = body.mobile_number.mobile
    const invalid = () => sendError(res, 400, 'Invalid or expired OTP', 'otp')

    try {
        const customer = await loginModel.findCustomerForLogin(body.mobile_number)
        if (!customer || !customer.mobileOtp || !customer.otpActive) return invalid()
        if (!checkAccount(res, customer, true)) return

        const attemptAllowed = await registerModel.useOtpAttempt(customer.customerId)
        if (!attemptAllowed) return sendError(res, 429, 'Too many wrong attempts. Please request a new OTP.', 'otp')

        if (!isOtpMatch(body.otp, customer.mobileOtp)) return invalid()

        // The OTP was sent to this mobile number, so it is also verified now (a talent waiting for
        // verification becomes active); the used OTP is removed
        return await sendLoginSuccess(req, res, customer, 'otp', body, {
            ...(awaitingOtp(customer) ? { status: '1' } : {}),
            isMobileVerified: true,
            mobileOtp: null,
            mobileOtpExpiresAt: null,
            mobileOtpAttempts: 0,
        })
    } catch (error) {
        return handleServerError(res, error, 'Login OTP verification')
    }
}

// POST /login/resend-otp: sends a new login OTP (30 seconds after the last one)
const resendLoginOtp = async (req, res) => {
    const result = resendOtpSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    res.locals.mobileNumber = result.data.mobile_number.mobile
    try {
        return await sendOtp(res, result.data.mobile_number, 'A new OTP has been sent to your registered mobile number')
    } catch (error) {
        return handleServerError(res, error, 'Login OTP resend')
    }
}

module.exports = { login, verifyLoginOtp, resendLoginOtp }