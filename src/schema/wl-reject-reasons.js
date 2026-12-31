const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, smallint, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

// Reject applicant reasons (status 1 = active, 0 = inactive)
const wlRejectReasons = mysqlTable("wl_reject_reasons", {
	reasonId: int("reason_id", { unsigned: true }).autoincrement().notNull(),
	reasonName: varchar("reason_name", { length: 100 }).notNull(),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_reject_reasons_status_sort").on(table.status, table.sortOrder),
	primaryKey({ columns: [table.reasonId], name: "wl_reject_reasons_reason_id"}),
	unique("uq_reject_reason_name").on(table.reasonName),
]);

module.exports = { wlRejectReasons };
