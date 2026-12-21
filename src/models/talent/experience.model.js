const { eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlCustomersExperience } = require('../../schema/wl-customers-experience')

const findCustomer = async (customerId) => {
    const [customer] = await db
        .select({
            customerType: wlCustomers.customerType,
            status: wlCustomers.status,
            appId: wlCustomers.appId,
            deviceId: wlCustomers.deviceId,
        })
        .from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId))
        .limit(1)

    return customer || null
}

const addExperience = async (experience) => {
    const [result] = await db.insert(wlCustomersExperience).values({
        ...experience,
        createdAt: sql`NOW()`,
    })

    return result.insertId
}

module.exports = { findCustomer, addExperience }
