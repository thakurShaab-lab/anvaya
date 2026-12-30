const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlPostReports = mysqlTable("wl_post_reports", {
	reportId: int("report_id", { unsigned: true }).autoincrement().notNull(),
	postId: int("post_id", { unsigned: true }).notNull().references(() => wlPosts.postId, { onDelete: "cascade", onUpdate: "cascade" } ),
	reporterId: int("reporter_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	reasonId: int("reason_id", { unsigned: true }).notNull().references(() => wlReportReasons.reasonId, { onDelete: "restrict", onUpdate: "cascade" } ),
	details: varchar({ length: 500 }),
	status: mysqlEnum(['pending','reviewed','action_taken','dismissed']).default('pending').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_post_reports_reason").on(table.reasonId),
	index("idx_post_reports_reporter").on(table.reporterId),
	index("idx_post_reports_status").on(table.status, table.createdAt),
	primaryKey({ columns: [table.reportId], name: "wl_post_reports_report_id"}),
	unique("uq_post_report_reporter").on(table.postId, table.reporterId),
]);

module.exports = { wlPostReports };
