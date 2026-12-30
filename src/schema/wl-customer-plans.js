const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, smallint, decimal, char, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlCustomerPlans = mysqlTable("wl_customer_plans", {
	customerPlanId: int("customer_plan_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	planId: int("plan_id", { unsigned: true }).notNull().references(() => wlPlans.planId, { onDelete: "restrict", onUpdate: "cascade" } ),
	planName: varchar("plan_name", { length: 100 }).notNull(),
	durationValue: smallint("duration_value", { unsigned: true }),
	durationUnit: mysqlEnum("duration_unit", ['1','2','3']),
	amount: decimal({ precision: 10, scale: 2 }).notNull(),
	currency: char({ length: 3 }).default('INR').notNull(),
	transactionRef: varchar("transaction_ref", { length: 40 }).notNull(),
	paymentMethod: mysqlEnum("payment_method", ['upi','card','net_banking']).notNull(),
	upiId: varchar("upi_id", { length: 100 }),
	gateway: varchar({ length: 30 }).default('manual').notNull(),
	gatewayPaymentId: varchar("gateway_payment_id", { length: 100 }),
	status: mysqlEnum(['active','replaced']).default('active').notNull(),
	startsAt: datetime("starts_at", { mode: 'string'}).notNull(),
	expiresAt: datetime("expires_at", { mode: 'string'}),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_customer_plan_plan").on(table.planId),
	index("idx_customer_plan_status").on(table.customerId, table.status, table.expiresAt),
	primaryKey({ columns: [table.customerPlanId], name: "wl_customer_plans_customer_plan_id"}),
	unique("uq_customer_plan_transaction_ref").on(table.transactionRef),
]);

module.exports = { wlCustomerPlans };
