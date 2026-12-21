const { mysqlTable, mysqlEnum, primaryKey, unique, int, decimal, char, datetime } = require("drizzle-orm/mysql-core");

const wlRegistrationFees = mysqlTable("wl_registration_fees", {
	feeId: int("fee_id", { unsigned: true }).autoincrement().notNull(),
	customerType: mysqlEnum("customer_type", ['1','2']).notNull(),
	feeAmount: decimal("fee_amount", { precision: 10, scale: 2 }),
	gstPercent: decimal("gst_percent", { precision: 5, scale: 2 }),
	currency: char({ length: 3 }).default('INR').notNull(),
	status: mysqlEnum(['0','1']).default('0').notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
	updatedBy: int("updated_by", { unsigned: true }).references(() => wlAdmin.adminId, { onDelete: "set null", onUpdate: "cascade" } ),
},
(table) => [
	primaryKey({ columns: [table.feeId], name: "wl_registration_fees_fee_id"}),
	unique("uq_registration_fee_type").on(table.customerType),
]);

module.exports = { wlRegistrationFees };
