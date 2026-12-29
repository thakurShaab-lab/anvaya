const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, varchar, datetime } = require("drizzle-orm/mysql-core");

// "Report post": one report per customer per post (anonymous to the post's author)
const wlPostReports = mysqlTable("wl_post_reports", {
	reportId: int("report_id", { unsigned: true }).autoincrement().notNull(),
	postId: int("post_id", { unsigned: true }).notNull(),
	reporterId: int("reporter_id", { unsigned: true }).notNull(),
	// wl_report_reasons.reason_id
	reasonId: int("reason_id", { unsigned: true }).notNull(),
	details: varchar({ length: 500 }),
	status: mysqlEnum(['pending','reviewed','action_taken','dismissed']).default('pending').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_post_reports_status").on(table.status, table.createdAt),
	index("idx_post_reports_reporter").on(table.reporterId),
	index("idx_post_reports_reason").on(table.reasonId),
	primaryKey({ columns: [table.reportId], name: "wl_post_reports_report_id"}),
	unique("uq_post_report_reporter").on(table.postId, table.reporterId),
]);

module.exports = { wlPostReports };
