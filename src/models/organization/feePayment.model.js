const { and, eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlRegistrationPayments } = require('../../schema/wl-registration-payments')

const findCustomerForFeePayment = async (customerId) => {
    const [customer] = await db
        .select({
            customerType: wlCustomers.customerType,
            status: wlCustomers.status,
            isFeePaid: wlCustomers.isFeePaid,
            appId: wlCustomers.appId,
            deviceId: wlCustomers.deviceId,
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)

    return customer || null
}

// Marks the fee paid and saves the payment (Payment History / invoice), together.
// Returns false when the fee was already paid.
const markFeePaid = async (customerId, payment) => db.transaction(async (tx) => {
    const [result] = await tx.update(wlCustomers)
        .set({ isFeePaid: '1', updatedAt: sql`NOW()` })
        .where(and(eq(wlCustomers.customerId, customerId), eq(wlCustomers.isFeePaid, '0')))
    if (result.affectedRows !== 1) return false

    await tx.insert(wlRegistrationPayments).values({ ...payment, customerId, status: 'success', paidAt: sql`NOW()` })
    return true
})

module.exports = { findCustomerForFeePayment, markFeePaid }
