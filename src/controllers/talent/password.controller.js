const bcrypt = require('bcryptjs')
const { z } = require('zod')
const env = require('../../config/env')
const logger = require('../../utils/logger')
const { fieldLabel, withFieldName } = require('../../utils/validationError')
const { generateOtp, hashOtp, isOtpMatch } = require('../../services/otp')
const { appId, deviceId } = require('./register.validation')
const passwordModel = require('../../models/talent/password.model')

// The code is returned in the response outside production only (same as registration OTP)
const otpForResponse = (otp) => (env.nodeEnv !== 'production' ? { otp } : {})

// "Mobile / Email" field: an email, or a mobile number with country code (10-digit Indian numbers may skip +91)
const emailOrMobile = z.string({ error: 'Mobile number or email is required' }).trim()
    .min(1, 'Mobile number or email is required')
    .max(120)
    .transform((value, ctx) => {
        if (value.includes('@')) {
            const email = value.toLowerCase()
            if (!z.email().safeParse(email).success) {
                ctx.addIssue({ code: 'custom', message: 'Enter a valid email address' })
                return z.NEVER
            }
            return { email, display: email }
        }

        const digits = value.replace(/[\s\-()]/g, '')
        let mobile = null
        if (/^[6-9]\d{9}$/.test(digits)) mobile = `+91${digits}`
        else if (/^\+[1-9]\d{6,17}$/.test(digits)) mobile = digits

        if (!mobile) {
            ctx.addIssue({ code: 'custom', message: 'Enter a valid email or mobile number (with country code, e.g. +91 9876543210)' })
            return z.NEVER
        }
        return { mobile, display: mobile }
    })

const forgotPasswordSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    email_or_mobile: emailOrMobile,
})

// Rules shown on the Reset Password screen
const newPassword = z.string({ error: 'New password is required' })
    .min(8, 'Password must be at least 8 characters')
    .max(64, 'Password must be 64 characters or fewer')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/\d/, 'Password must contain at least one number')
    .regex(/[^A-Za-z0-9\s]/, 'Password must contain at least one special character')
    .regex(/^\S+$/, 'Password cannot contain spaces')

const resetPasswordSchema = z.strictObject({
    app_id: appId,
    device_id: deviceId,
    email_or_mobile: emailOrMobile,
    otp: z.string({ error: 'Code is required' }).trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
    new_password: newPassword,
    confirm_password: z.string({ error: 'Confirm password is required' }),
}).superRefine((data, ctx) => {
    if (data.new_password !== data.confirm_password) {
        ctx.addIssue({ code: 'custom', path: ['confirm_password'], message: "Passwords don't match" })
    }
})

const sendError = (res, status, message, field = null) => {
    return res.status(status).json({ success: false, message, field })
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

const handleServerError = (res, error, action) => {
    const dbError = error.cause || error
    logger.error(`${action} failed`, { code: dbError.code, message: dbError.message })

    const dbUnavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR'].includes(dbError.code)
    if (dbUnavailable) return sendError(res, 503, 'Service is temporarily unavailable. Please try again shortly.')
    return sendError(res, 500, 'Something went wrong. Please try again later.')
}

const isEligible = (customer) => customer && customer.customerType === '1' && customer.status === '1'

// Step 1 (also used for "Resend"): sends a 6-digit reset code to a talent account.
// The same reply is given whether or not an account exists, so the API cannot be used to look up accounts.
const forgotPassword = async (req, res) => {
    const result = forgotPasswordSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const login = result.data.email_or_mobile
    let otp = null

    try {
        const customer = await passwordModel.findCustomerByLogin(login)

        // Within 30 seconds of the last code no new code is created (the app shows the Resend timer)
        if (isEligible(customer) && !(customer.resetOtp && customer.resendWaitSeconds > 0)) {
            otp = generateOtp()
            await passwordModel.saveResetOtp(customer.customerId, hashOtp(otp))
            logger.info('Password reset code created', { customerId: customer.customerId, via: login.email ? 'email' : 'mobile' })
        }

        return res.status(200).json({
            success: true,
            message: `If an account exists for ${login.display}, a 6-digit code has been sent to it.`,
            data: {
                sent_to: login.display,
                otp_expires_in_minutes: passwordModel.RESET_OTP_EXPIRY_MINUTES,
                resend_after_seconds: passwordModel.RESET_OTP_RESEND_SECONDS,
                ...(otp ? otpForResponse(otp) : {}),
            },
        })
    } catch (error) {
        return handleServerError(res, error, 'Forgot password')
    }
}

// Step 2: checks the code and sets the new password
const resetPassword = async (req, res) => {
    const result = resetPasswordSchema.safeParse(req.body ?? {})
    if (!result.success) return sendBadRequest(res, result.error)

    const { email_or_mobile: login, otp, new_password: password } = result.data
    const invalidCode = () => sendError(res, 400, 'Invalid or expired code', 'otp')

    try {
        const customer = await passwordModel.findCustomerByLogin(login)
        // Unknown account, no code, expired code and wrong code all get the same reply
        if (!isEligible(customer) || !customer.resetOtp || !customer.otpActive) return invalidCode()

        const attemptAllowed = await passwordModel.useResetAttempt(customer.customerId)
        if (!attemptAllowed) return sendError(res, 429, 'Too many wrong attempts. Please request a new code.', 'otp')

        if (!isOtpMatch(otp, customer.resetOtp)) return invalidCode()

        const updated = await passwordModel.resetPassword(customer.customerId, customer.resetOtp, await bcrypt.hash(password, 12))
        if (!updated) return invalidCode()

        logger.info('Password reset', { customerId: customer.customerId })

        return res.status(200).json({
            success: true,
            message: 'Password reset successfully. Please log in with your new password.',
        })
    } catch (error) {
        return handleServerError(res, error, 'Reset password')
    }
}

module.exports = { forgotPassword, resetPassword }
