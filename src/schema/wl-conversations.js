const { mysqlTable, primaryKey, index, unique, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlConversations = mysqlTable("wl_conversations", {
	conversationId: int("conversation_id", { unsigned: true }).autoincrement().notNull(),
	customerOneId: int("customer_one_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	customerTwoId: int("customer_two_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	lastMessageId: int("last_message_id", { unsigned: true }),
	oneLastReadId: int("one_last_read_id", { unsigned: true }).default(0).notNull(),
	twoLastReadId: int("two_last_read_id", { unsigned: true }).default(0).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_conversation_two").on(table.customerTwoId),
	primaryKey({ columns: [table.conversationId], name: "wl_conversations_conversation_id"}),
	unique("uq_conversation_pair").on(table.customerOneId, table.customerTwoId),
]);

module.exports = { wlConversations };
