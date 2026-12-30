const { mysqlTable, mysqlEnum, primaryKey, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlPrivacySettings = mysqlTable("wl_privacy_settings", {
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	profileVisibility: mysqlEnum("profile_visibility", ['everyone','organizations','only_me']).default('everyone').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	primaryKey({ columns: [table.customerId], name: "wl_privacy_settings_customer_id"}),
]);

module.exports = { wlPrivacySettings };
