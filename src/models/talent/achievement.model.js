const { sql } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlCustomersAchievement } = require('../../schema/wl-customers-achievement')
const { wlPortfolioMedia } = require('../../schema/wl-portfolio-media')
const { getPortfolioId } = require('./portfolioMedia.model')

// Saves the achievement; a certificate file is also added to wl_portfolio_media (achievement_document)
const addAchievement = async (achievement) => db.transaction(async (tx) => {
    const portfolioId = achievement.attachment ? await getPortfolioId(tx, achievement.customerId) : null

    const [result] = await tx.insert(wlCustomersAchievement).values({
        ...achievement,
        createdAt: sql`NOW()`,
    })

    if (achievement.attachment) {
        await tx.insert(wlPortfolioMedia).values({
            portfolioId,
            customerId: achievement.customerId,
            achievementDocument: achievement.attachment,
        })
    }

    return result.insertId
})

module.exports = { addAchievement }
