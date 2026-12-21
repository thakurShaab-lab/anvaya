const { and, eq, isNotNull, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlPortfolioMedia } = require('../../schema/wl-portfolio-media')

// Inside a transaction: locks the customer row and returns their portfolio ID, creating the portfolio row if needed
const getPortfolioId = async (tx, customerId) => {
    await tx.select({ id: wlCustomers.customerId }).from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId)).for('update')

    const [portfolio] = await tx.select({ portfolioId: wlPortfolio.portfolioId }).from(wlPortfolio)
        .where(eq(wlPortfolio.customerId, customerId)).orderBy(wlPortfolio.portfolioId).limit(1)
    if (portfolio) return portfolio.portfolioId

    const [result] = await tx.insert(wlPortfolio).values({ customerId })
    return result.insertId
}

const countActiveMedia = async (tx, customerId, column) => {
    const [{ count }] = await tx.select({ count: sql`COUNT(*)`.mapWith(Number) }).from(wlPortfolioMedia)
        .where(and(
            eq(wlPortfolioMedia.customerId, customerId),
            eq(wlPortfolioMedia.status, '1'),
            isNotNull(wlPortfolioMedia[column]),
        ))
    return count
}

// groups: [{ column: 'portfolioImage' | 'portfolioVideo', limit, filenames: [...] }]
// Adds all files, or none when any group would go over its limit. Returns the new IDs and counts per column.
const addPortfolioMedia = async (customerId, groups) => db.transaction(async (tx) => {
    const portfolioId = await getPortfolioId(tx, customerId)

    const counts = {}
    for (const { column, limit, filenames } of groups) {
        counts[column] = await countActiveMedia(tx, customerId, column)
        if (counts[column] + filenames.length > limit) {
            return { limitReached: column, existing: counts[column] }
        }
    }

    const ids = {}
    for (const { column, filenames } of groups) {
        ids[column] = []
        for (const filename of filenames) {
            const [result] = await tx.insert(wlPortfolioMedia).values({ portfolioId, customerId, [column]: filename })
            ids[column].push(result.insertId)
        }
        counts[column] += filenames.length
    }

    return { limitReached: null, ids, counts }
})

module.exports = { getPortfolioId, addPortfolioMedia }
