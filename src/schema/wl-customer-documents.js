const { mysqlTable, mysqlEnum, primaryKey, index, int, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlCustomerDocuments = mysqlTable("wl_customer_documents", {
	documentId: int("document_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	documentType: mysqlEnum("document_type", ['registration','verification']).notNull(),
	fileName: varchar("file_name", { length: 255 }).notNull(),
	originalName: varchar("original_name", { length: 255 }).default('').notNull(),
	fileSize: int("file_size", { unsigned: true }).default(0).notNull(),
	status: mysqlEnum(['0','1']).default('0').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_customer_documents_customer").on(table.customerId, table.documentType),
	primaryKey({ columns: [table.documentId], name: "wl_customer_documents_document_id"}),
]);

module.exports = { wlCustomerDocuments };
