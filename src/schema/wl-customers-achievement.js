const { mysqlTable, primaryKey, index, int, smallint, varchar, text, datetime } = require("drizzle-orm/mysql-core");

const wlCustomersAchievement = mysqlTable("wl_customers_achievement", {
	achievementId: int("achievement_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	title: varchar({ length: 100 }).notNull(),
	awardedBy: varchar("awarded_by", { length: 150 }).notNull(),
	description: text().notNull(),
	year: varchar({ length: 4 }).notNull(),
	attachment: varchar({ length: 1000 }),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_achievement_customer").on(table.customerId, table.sortOrder, table.year),
	primaryKey({ columns: [table.achievementId], name: "wl_customers_achievement_achievement_id"}),
]);

module.exports = { wlCustomersAchievement };
