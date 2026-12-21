const { and, eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')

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

const markFeePaid = async (customerId) => {
    const [result] = await db.update(wlCustomers)
        .set({ isFeePaid: '1', updatedAt: sql`NOW()` })
        .where(and(eq(wlCustomers.customerId, customerId), eq(wlCustomers.isFeePaid, '0')))

    return result.affectedRows === 1
}

module.exports = { findCustomerForFeePayment, markFeePaid }
