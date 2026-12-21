const { eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { OTP_EXPIRY_MINUTES } = require('./register.model')

const MAX_LOGIN_TRIES = 5
const BLOCK_MINUTES = 15
const OTP_RESEND_SECONDS = 30

// by: { email } | { mobile: '+919876543210' } | { googleId } | { appleId }
const whereLogin = (by) => {
    if (by.email) return eq(wlCustomers.email, by.email)
    if (by.mobile) return sql`REPLACE(REPLACE(${wlCustomers.mobileNumber}, ' ', ''), '-', '') = ${by.mobile}`
    if (by.googleId) return eq(wlCustomers.googleId, by.googleId)
    return eq(wlCustomers.appleId, by.appleId)
}

const findCustomerForLogin = async (by) => {
    const [customer] = await db
        .select({
            customerId: wlCustomers.customerId,
            customerType: wlCustomers.customerType,
            firstName: wlCustomers.firstName,
            lastName: wlCustomers.lastName,
            organizationName: wlCustomers.organizationName,
            email: wlCustomers.email,
            mobileNumber: wlCustomers.mobileNumber,
            isMobileVerified: wlCustomers.isMobileVerified,
            verificationStatus: wlCustomers.verificationStatus,
            isFeePaid: wlCustomers.isFeePaid,
            profileImage: wlCustomers.profileImage,
            status: wlCustomers.status,
            password: wlCustomers.password,
            googleId: wlCustomers.googleId,
            appleId: wlCustomers.appleId,
            mobileOtp: wlCustomers.mobileOtp,
            otpActive: sql`${wlCustomers.mobileOtpExpiresAt} > NOW()`.mapWith(Boolean),
            // Seconds before a new OTP can be sent (last OTP sent less than 30 seconds ago)
            otpResendWaitSeconds: sql`GREATEST(0, COALESCE(TIMESTAMPDIFF(SECOND, NOW(), DATE_SUB(${wlCustomers.mobileOtpExpiresAt}, INTERVAL ${OTP_EXPIRY_MINUTES * 60 - OTP_RESEND_SECONDS} SECOND)), 0))`.mapWith(Number),
            loginTries: wlCustomers.numberOfLoginTry,
            // Seconds left while blocked after too many wrong passwords
            blockedSeconds: sql`GREATEST(0, COALESCE(TIMESTAMPDIFF(SECOND, NOW(), ${wlCustomers.blockTime}), 0))`.mapWith(Number),
        })
        .from(wlCustomers)
        .where(whereLogin(by))
        .limit(1)

    return customer || null
}

// Wrong password: counts the try; the 5th wrong try blocks password login for 15 minutes.
// (MySQL applies SET left to right, so block_time is set before the counter is reset.)
const recordFailedLogin = async (customerId) => {
    await db.update(wlCustomers)
        .set({
            blockTime: sql`IF(${wlCustomers.numberOfLoginTry} + 1 >= ${MAX_LOGIN_TRIES}, DATE_ADD(NOW(), INTERVAL ${BLOCK_MINUTES} MINUTE), ${wlCustomers.blockTime})`,
            numberOfLoginTry: sql`IF(${wlCustomers.numberOfLoginTry} + 1 >= ${MAX_LOGIN_TRIES}, 0, ${wlCustomers.numberOfLoginTry} + 1)`,
        })
        .where(eq(wlCustomers.customerId, customerId))
}

// Successful login. extra: other columns to set at the same time (e.g. clear the used OTP).
// last_login_date takes the previous current_login before current_login is updated.
const recordLogin = async (customerId, ipAddress, extra = {}) => {
    await db.update(wlCustomers)
        .set({
            lastLoginDate: sql`${wlCustomers.currentLogin}`,
            currentLogin: sql`NOW()`,
            numberOfLoginTry: 0,
            blockTime: null,
            ipAddress,
            ...extra,
        })
        .where(eq(wlCustomers.customerId, customerId))
}

module.exports = {
    MAX_LOGIN_TRIES,
    BLOCK_MINUTES,
    OTP_RESEND_SECONDS,
    findCustomerForLogin,
    recordFailedLogin,
    recordLogin,
}
