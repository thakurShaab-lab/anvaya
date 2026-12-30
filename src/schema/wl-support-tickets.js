const { mysqlTable, mysqlEnum, primaryKey, index, int, varchar, text, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlSupportTickets = mysqlTable("wl_support_tickets", {
	ticketId: int("ticket_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	category: mysqlEnum(['payments','account','applications','auditions','other']).notNull(),
	subject: varchar({ length: 150 }).notNull(),
	description: text().notNull(),
	screenshot: varchar({ length: 255 }),
	status: mysqlEnum(['open','in_progress','resolved','closed']).default('open').notNull(),
	adminReply: text("admin_reply"),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
	resolvedAt: datetime("resolved_at", { mode: 'string'}),
},
(table) => [
	index("idx_support_tickets_customer").on(table.customerId, table.ticketId),
	index("idx_support_tickets_status").on(table.status),
	primaryKey({ columns: [table.ticketId], name: "wl_support_tickets_ticket_id"}),
]);

module.exports = { wlSupportTickets };
