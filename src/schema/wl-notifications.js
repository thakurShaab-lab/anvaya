const { mysqlTable, mysqlEnum, primaryKey, index, int, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlNotifications = mysqlTable("wl_notifications", {
	notificationId: int("notification_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	type: mysqlEnum(['opportunity','application','audition','result','plan','general']).default('general').notNull(),
	title: varchar({ length: 150 }).notNull(),
	message: varchar({ length: 500 }),
	referenceType: mysqlEnum("reference_type", ['project','application','post','plan']),
	referenceId: int("reference_id", { unsigned: true }),
	readAt: datetime("read_at", { mode: 'string'}),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_notifications_customer").on(table.customerId, table.type, table.notificationId),
	index("idx_notifications_unread").on(table.customerId, table.readAt),
	primaryKey({ columns: [table.notificationId], name: "wl_notifications_notification_id"}),
]);

module.exports = { wlNotifications };
