const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, decimal, char, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlRegistrationPayments = mysqlTable("wl_registration_payments", {
	registrationPaymentId: int("registration_payment_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	customerType: mysqlEnum("customer_type", ['1','2']).notNull(),
	transactionRef: varchar("transaction_ref", { length: 40 }).notNull(),
	feeAmount: decimal("fee_amount", { precision: 10, scale: 2 }).notNull(),
	gstPercent: decimal("gst_percent", { precision: 5, scale: 2 }).default('0.00').notNull(),
	gstAmount: decimal("gst_amount", { precision: 10, scale: 2 }).default('0.00').notNull(),
	totalAmount: decimal("total_amount", { precision: 10, scale: 2 }).notNull(),
	currency: char({ length: 3 }).default('INR').notNull(),
	gateway: varchar({ length: 30 }).default('manual').notNull(),
	gatewayPaymentId: varchar("gateway_payment_id", { length: 100 }),
	status: mysqlEnum(['success','failed']).default('success').notNull(),
	paidAt: datetime("paid_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_registration_payments_customer").on(table.customerId, table.paidAt),
	primaryKey({ columns: [table.registrationPaymentId], name: "wl_registration_payments_registration_payment_id"}),
	unique("uq_registration_payment_ref").on(table.transactionRef),
]);

module.exports = { wlRegistrationPayments };
