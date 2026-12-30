const { mysqlTable, primaryKey, index, unique, int, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlSearchHistory = mysqlTable("wl_search_history", {
	searchId: int("search_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	keyword: varchar({ length: 100 }).notNull(),
	searchedAt: datetime("searched_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_search_history_recent").on(table.customerId, table.searchedAt),
	primaryKey({ columns: [table.searchId], name: "wl_search_history_search_id"}),
	unique("uq_search_history_keyword").on(table.customerId, table.keyword),
]);

module.exports = { wlSearchHistory };
