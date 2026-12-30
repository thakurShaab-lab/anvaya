const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, decimal, char, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlApplicationPayments = mysqlTable("wl_application_payments", {
	paymentId: int("payment_id", { unsigned: true }).autoincrement().notNull(),
	applicationId: int("application_id", { unsigned: true }).notNull().references(() => wlProjectApplications.applicationId, { onDelete: "cascade", onUpdate: "cascade" } ),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	transactionRef: varchar("transaction_ref", { length: 40 }).notNull(),
	amount: decimal({ precision: 10, scale: 2 }).notNull(),
	currency: char({ length: 3 }).default('INR').notNull(),
	paymentMethod: mysqlEnum("payment_method", ['upi','card','net_banking']).notNull(),
	upiId: varchar("upi_id", { length: 100 }),
	gateway: varchar({ length: 30 }).default('manual').notNull(),
	gatewayPaymentId: varchar("gateway_payment_id", { length: 100 }),
	status: mysqlEnum(['success','failed']).default('success').notNull(),
	paidAt: datetime("paid_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_application_payments_application").on(table.applicationId),
	index("idx_application_payments_customer").on(table.customerId, table.paidAt),
	primaryKey({ columns: [table.paymentId], name: "wl_application_payments_payment_id"}),
	unique("uq_application_payment_ref").on(table.transactionRef),
]);

module.exports = { wlApplicationPayments };
