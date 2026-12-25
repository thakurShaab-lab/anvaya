const { asc, desc, eq, sql } = require('drizzle-orm')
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

// All achievements of the talent, in the same order as the portfolio
const listAchievements = async (customerId) => db
    .select({
        id: wlCustomersAchievement.achievementId,
        title: wlCustomersAchievement.title,
        awardedBy: wlCustomersAchievement.awardedBy,
        description: wlCustomersAchievement.description,
        year: wlCustomersAchievement.year,
        attachment: wlCustomersAchievement.attachment,
    })
    .from(wlCustomersAchievement)
    .where(eq(wlCustomersAchievement.customerId, customerId))
    .orderBy(asc(wlCustomersAchievement.sortOrder), desc(wlCustomersAchievement.year), desc(wlCustomersAchievement.achievementId))

module.exports = { addAchievement, listAchievements }
