const { mysqlTable, primaryKey, index, unique, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlSavedProjects = mysqlTable("wl_saved_projects", {
	savedProjectId: int("saved_project_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	projectId: int("project_id", { unsigned: true }).notNull().references(() => wlProjects.projectId, { onDelete: "cascade", onUpdate: "cascade" } ),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_saved_projects_project").on(table.projectId),
	primaryKey({ columns: [table.savedProjectId], name: "wl_saved_projects_saved_project_id"}),
	unique("uq_saved_project").on(table.customerId, table.projectId),
]);

module.exports = { wlSavedProjects };
