const { mysqlTable, mysqlEnum, primaryKey, index, int, varchar, text, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlMessages = mysqlTable("wl_messages", {
	messageId: int("message_id", { unsigned: true }).autoincrement().notNull(),
	conversationId: int("conversation_id", { unsigned: true }).notNull().references(() => wlConversations.conversationId, { onDelete: "cascade", onUpdate: "cascade" } ),
	senderId: int("sender_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	message: text(),
	attachmentFile: varchar("attachment_file", { length: 255 }),
	attachmentName: varchar("attachment_name", { length: 255 }),
	attachmentType: mysqlEnum("attachment_type", ['image','pdf']),
	attachmentSize: int("attachment_size", { unsigned: true }),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_messages_conversation").on(table.conversationId, table.messageId),
	primaryKey({ columns: [table.messageId], name: "wl_messages_message_id"}),
]);

module.exports = { wlMessages };
