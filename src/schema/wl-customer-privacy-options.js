const { mysqlTable, mysqlEnum, primaryKey, index, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlCustomerPrivacyOptions = mysqlTable("wl_customer_privacy_options", {
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	optionId: int("option_id", { unsigned: true }).notNull().references(() => wlPrivacyOptions.optionId, { onDelete: "cascade", onUpdate: "cascade" } ),
	isEnabled: mysqlEnum("is_enabled", ['0','1']).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_customer_privacy_option").on(table.optionId),
	primaryKey({ columns: [table.customerId, table.optionId], name: "wl_customer_privacy_options_customer_id_option_id"}),
]);

module.exports = { wlCustomerPrivacyOptions };
