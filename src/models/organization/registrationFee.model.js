const { eq } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlRegistrationFees } = require('../../schema/wl-registration-fees')
const { wlCustomers } = require('../../schema/wl-customers')

const findCustomerType = async (customerId) => {
    const [customer] = await db
        .select({ customerType: wlCustomers.customerType })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)

    return customer || null
}

const findFeeByCustomerType = async (customerType) => {
    const [fee] = await db
        .select({
            feeAmount: wlRegistrationFees.feeAmount,
            gstPercent: wlRegistrationFees.gstPercent,
            currency: wlRegistrationFees.currency,
            status: wlRegistrationFees.status,
        })
        .from(wlRegistrationFees)
        .where(eq(wlRegistrationFees.customerType, customerType))
        .limit(1)

    return fee || null
}

module.exports = { findCustomerType, findFeeByCustomerType }
