const { mysqlTable, primaryKey, int, datetime } = require("drizzle-orm/mysql-core");

const wlCustomerPresence = mysqlTable("wl_customer_presence", {
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	lastSeenAt: datetime("last_seen_at", { mode: 'string'}).notNull(),
},
(table) => [
	primaryKey({ columns: [table.customerId], name: "wl_customer_presence_customer_id"}),
]);

module.exports = { wlCustomerPresence };
