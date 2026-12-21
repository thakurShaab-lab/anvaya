const { mysqlTable, mysqlEnum, primaryKey, index, int, varchar, timestamp } = require("drizzle-orm/mysql-core");

const wlPortfolio = mysqlTable("wl_portfolio", {
	portfolioId: int("portfolio_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull(),
	skillCatId: varchar("skill_cat_id", { length: 255 }),
	skillId: varchar("skill_id", { length: 255 }),
	experience: varchar({ length: 255 }),
	languages: varchar({ length: 255 }),
	specialization: varchar({ length: 255 }),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: timestamp({ mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp({ mode: 'string' }).defaultNow().onUpdateNow().notNull(),
	youtubeLink: varchar("youtube_link", { length: 255 }),
	instagramLink: varchar("instagram_link", { length: 255 }),
	facebookLink: varchar("facebook_link", { length: 255 }),
	spotifyLink: varchar("spotify_link", { length: 255 }),
	websiteLink: varchar("website_link", { length: 255 }),
},
(table) => [
	index("idx_customer_id").on(table.customerId),
	primaryKey({ columns: [table.portfolioId], name: "wl_portfolio_portfolio_id"}),
]);

module.exports = { wlPortfolio };
