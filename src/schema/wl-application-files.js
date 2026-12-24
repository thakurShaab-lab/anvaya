const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, smallint, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

// Files of a project application (Apply for Audition): documents, audition photos, intro / performance video
const wlApplicationFiles = mysqlTable("wl_application_files", {
	applicationFileId: int("application_file_id", { unsigned: true }).autoincrement().notNull(),
	applicationId: int("application_id", { unsigned: true }).notNull(),
	fileType: mysqlEnum("file_type", ['document','audition_photo','intro_video','performance_video']).notNull(),
	// Documents only: the project's document name this file is for
	documentName: varchar("document_name", { length: 100 }),
	fileName: varchar("file_name", { length: 255 }).notNull(),
	originalName: varchar("original_name", { length: 255 }).default('').notNull(),
	fileSize: int("file_size", { unsigned: true }).default(0).notNull(),
	durationSeconds: smallint("duration_seconds", { unsigned: true }),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_application_files_type").on(table.applicationId, table.fileType),
	primaryKey({ columns: [table.applicationFileId], name: "wl_application_files_application_file_id"}),
	unique("uq_application_document").on(table.applicationId, table.documentName),
]);

module.exports = { wlApplicationFiles };
