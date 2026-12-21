const { mysqlTable, mysqlEnum, primaryKey, index, int, varchar, timestamp } = require("drizzle-orm/mysql-core");

const wlPortfolioMedia = mysqlTable("wl_portfolio_media", {
	portfolioMediaId: int("portfolio_media_id", { unsigned: true }).autoincrement().notNull(),
	portfolioId: int("portfolio_id", { unsigned: true }).notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull(),
	portfolioImage: varchar("portfolio_image", { length: 255 }),
	portfolioVideo: varchar("portfolio_video", { length: 255 }),
	achievementDocument: varchar("achievement_document", { length: 255 }),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: timestamp("created_at", { mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { mode: 'string' }).defaultNow().onUpdateNow().notNull(),
},
(table) => [
	index("idx_customer_id").on(table.customerId),
	index("idx_portfolio_id").on(table.portfolioId),
	primaryKey({ columns: [table.portfolioMediaId], name: "wl_portfolio_media_portfolio_media_id"}),
]);

module.exports = { wlPortfolioMedia };
