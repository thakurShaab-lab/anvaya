const { and, eq, gt, lt, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')

const RESET_OTP_EXPIRY_MINUTES = 10
const RESET_OTP_MAX_ATTEMPTS = 5
const RESET_OTP_RESEND_SECONDS = 30

// login: { email } or { mobile } ("+919876543210"; saved numbers have spaces, e.g. "+91 98765 43210")
const findCustomerByLogin = async (login) => {
    const [customer] = await db
        .select({
            customerId: wlCustomers.customerId,
            customerType: wlCustomers.customerType,
            status: wlCustomers.status,
            resetOtp: wlCustomers.passwordResetOtp,
            otpActive: sql`${wlCustomers.passwordResetOtpExpiresAt} > NOW()`.mapWith(Boolean),
            // Seconds left before a new code can be sent (code sent less than 30 seconds ago)
            resendWaitSeconds: sql`GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(), DATE_SUB(${wlCustomers.passwordResetOtpExpiresAt}, INTERVAL ${RESET_OTP_EXPIRY_MINUTES * 60 - RESET_OTP_RESEND_SECONDS} SECOND)))`.mapWith(Number),
        })
        .from(wlCustomers)
        .where(login.email
            ? eq(wlCustomers.email, login.email)
            : sql`REPLACE(REPLACE(${wlCustomers.mobileNumber}, ' ', ''), '-', '') = ${login.mobile}`)
        .limit(1)

    return customer || null
}

const saveResetOtp = async (customerId, otpHash) => {
    await db.update(wlCustomers)
        .set({
            passwordResetOtp: otpHash,
            passwordResetOtpExpiresAt: sql`DATE_ADD(NOW(), INTERVAL ${RESET_OTP_EXPIRY_MINUTES} MINUTE)`,
            passwordResetOtpAttempts: 0,
            updatedAt: sql`NOW()`,
        })
        .where(eq(wlCustomers.customerId, customerId))
}

// Counts one attempt; false when the attempt limit is already reached
const useResetAttempt = async (customerId) => {
    const [result] = await db.update(wlCustomers)
        .set({ passwordResetOtpAttempts: sql`${wlCustomers.passwordResetOtpAttempts} + 1` })
        .where(and(
            eq(wlCustomers.customerId, customerId),
            lt(wlCustomers.passwordResetOtpAttempts, RESET_OTP_MAX_ATTEMPTS),
        ))

    return result.affectedRows === 1
}

// Sets the new password and removes the code, only while the same code is still valid (single use)
const resetPassword = async (customerId, otpHash, passwordHash) => {
    const [result] = await db.update(wlCustomers)
        .set({
            password: passwordHash,
            passwordResetOtp: null,
            passwordResetOtpExpiresAt: null,
            passwordResetOtpAttempts: 0,
            updatedAt: sql`NOW()`,
        })
        .where(and(
            eq(wlCustomers.customerId, customerId),
            eq(wlCustomers.passwordResetOtp, otpHash),
            gt(wlCustomers.passwordResetOtpExpiresAt, sql`NOW()`),
        ))

    return result.affectedRows === 1
}

module.exports = {
    RESET_OTP_EXPIRY_MINUTES,
    RESET_OTP_MAX_ATTEMPTS,
    RESET_OTP_RESEND_SECONDS,
    findCustomerByLogin,
    saveResetOtp,
    useResetAttempt,
    resetPassword,
}
