const { mysqlTable, mysqlEnum, primaryKey, index, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlApplicationStatusHistory = mysqlTable("wl_application_status_history", {
	historyId: int("history_id", { unsigned: true }).autoincrement().notNull(),
	applicationId: int("application_id", { unsigned: true }).notNull().references(() => wlProjectApplications.applicationId, { onDelete: "cascade", onUpdate: "cascade" } ),
	status: mysqlEnum(['applied','under_review','shortlisted','selected','rejected']).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_application_status_history").on(table.applicationId, table.status),
	primaryKey({ columns: [table.historyId], name: "wl_application_status_history_history_id"}),
]);

module.exports = { wlApplicationStatusHistory };
