const { mysqlTable, mysqlEnum, primaryKey, index, int, tinyint, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlProjectDocuments = mysqlTable("wl_project_documents", {
	projectDocumentId: int("project_document_id", { unsigned: true }).autoincrement().notNull(),
	projectId: int("project_id", { unsigned: true }).notNull().references(() => wlProjects.projectId, { onDelete: "cascade", onUpdate: "cascade" } ),
	documentName: varchar("document_name", { length: 100 }).notNull(),
	requirement: mysqlEnum(['required','optional','under_18']).default('required').notNull(),
	sortOrder: tinyint("sort_order", { unsigned: true }).default(0).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_project_documents_project").on(table.projectId, table.sortOrder),
	primaryKey({ columns: [table.projectDocumentId], name: "wl_project_documents_project_document_id"}),
]);

module.exports = { wlProjectDocuments };
