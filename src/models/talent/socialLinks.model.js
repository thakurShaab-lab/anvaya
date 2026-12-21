const { eq, sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomers } = require('../../schema/wl-customers')
const { wlPortfolio } = require('../../schema/wl-portfolio')

const LINK_COLUMNS = {
    instagramLink: wlPortfolio.instagramLink,
    youtubeLink: wlPortfolio.youtubeLink,
    facebookLink: wlPortfolio.facebookLink,
    spotifyLink: wlPortfolio.spotifyLink,
    websiteLink: wlPortfolio.websiteLink,
}

// links: only the columns to change, e.g. { instagramLink: 'https://…', facebookLink: null }.
// Updates the customer's portfolio row, or creates it when there is none. Returns all saved links.
const saveSocialLinks = async (customerId, links) => db.transaction(async (tx) => {
    // Lock the customer so two requests at once cannot both create a portfolio row
    await tx.select({ id: wlCustomers.customerId }).from(wlCustomers)
        .where(eq(wlCustomers.customerId, customerId)).for('update')

    const [portfolio] = await tx.select({ portfolioId: wlPortfolio.portfolioId }).from(wlPortfolio)
        .where(eq(wlPortfolio.customerId, customerId)).orderBy(wlPortfolio.portfolioId).limit(1)

    let portfolioId = portfolio?.portfolioId
    if (portfolioId) {
        if (Object.keys(links).length) {
            await tx.update(wlPortfolio).set({ ...links, updatedAt: sql`NOW()` }).where(eq(wlPortfolio.portfolioId, portfolioId))
        }
    } else {
        const [result] = await tx.insert(wlPortfolio).values({ customerId, ...links })
        portfolioId = result.insertId
    }

    const [saved] = await tx.select(LINK_COLUMNS).from(wlPortfolio).where(eq(wlPortfolio.portfolioId, portfolioId))
    return saved
})

module.exports = { saveSocialLinks }
