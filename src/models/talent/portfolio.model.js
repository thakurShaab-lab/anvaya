const { and, asc, desc, eq } = require('drizzle-orm')
const db = require('../../config/drizzle')
const { wlPortfolio } = require('../../schema/wl-portfolio')
const { wlPortfolioMedia } = require('../../schema/wl-portfolio-media')
const { wlCustomersAchievement } = require('../../schema/wl-customers-achievement')

const findPortfolio = async (customerId) => {
    const [portfolio] = await db
        .select({
            portfolioId: wlPortfolio.portfolioId,
            instagramLink: wlPortfolio.instagramLink,
            youtubeLink: wlPortfolio.youtubeLink,
            facebookLink: wlPortfolio.facebookLink,
            spotifyLink: wlPortfolio.spotifyLink,
            websiteLink: wlPortfolio.websiteLink,
        })
        .from(wlPortfolio)
        .where(eq(wlPortfolio.customerId, customerId))
        .orderBy(wlPortfolio.portfolioId)
        .limit(1)

    return portfolio || null
}

// Active photos, videos and certificate files, oldest first (upload order)
const findPortfolioMedia = async (customerId) => db
    .select({
        id: wlPortfolioMedia.portfolioMediaId,
        image: wlPortfolioMedia.portfolioImage,
        video: wlPortfolioMedia.portfolioVideo,
        document: wlPortfolioMedia.achievementDocument,
    })
    .from(wlPortfolioMedia)
    .where(and(eq(wlPortfolioMedia.customerId, customerId), eq(wlPortfolioMedia.status, '1')))
    .orderBy(asc(wlPortfolioMedia.portfolioMediaId))

const findAchievements = async (customerId) => db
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

module.exports = { findPortfolio, findPortfolioMedia, findAchievements }
