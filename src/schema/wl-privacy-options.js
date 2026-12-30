const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, smallint, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlPrivacyOptions = mysqlTable("wl_privacy_options", {
	optionId: int("option_id", { unsigned: true }).autoincrement().notNull(),
	optionKey: varchar("option_key", { length: 50 }).notNull(),
	title: varchar({ length: 100 }).notNull(),
	subtitle: varchar({ length: 255 }),
	defaultValue: mysqlEnum("default_value", ['0','1']).default('1').notNull(),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_privacy_options_status_sort").on(table.status, table.sortOrder),
	primaryKey({ columns: [table.optionId], name: "wl_privacy_options_option_id"}),
	unique("uq_privacy_option_key").on(table.optionKey),
]);

module.exports = { wlPrivacyOptions };
