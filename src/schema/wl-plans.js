const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, smallint, decimal, char, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlPlans = mysqlTable("wl_plans", {
	planId: int("plan_id", { unsigned: true }).autoincrement().notNull(),
	customerType: mysqlEnum("customer_type", ['1','2']).notNull(),
	planName: varchar("plan_name", { length: 100 }).notNull(),
	planDescription: varchar("plan_description", { length: 1000 }),
	planType: mysqlEnum("plan_type", ['1','2']).default('2').notNull(),
	price: decimal({ precision: 10, scale: 2 }),
	currency: char({ length: 3 }).default('INR').notNull(),
	durationValue: smallint("duration_value", { unsigned: true }),
	durationUnit: mysqlEnum("duration_unit", ['1','2','3']),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	isPopular: mysqlEnum("is_popular", ['0','1']).default('0').notNull(),
	status: mysqlEnum(['0','1']).default('0').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
	updatedBy: int("updated_by", { unsigned: true }).references(() => wlAdmin.adminId, { onDelete: "set null", onUpdate: "cascade" } ),
},
(table) => [
	index("idx_plan_type_status_sort").on(table.customerType, table.status, table.sortOrder),
	primaryKey({ columns: [table.planId], name: "wl_plans_plan_id"}),
	unique("uq_plan_id_type").on(table.planId, table.customerType),
	unique("uq_plan_type_name").on(table.customerType, table.planName),
]);

module.exports = { wlPlans };
