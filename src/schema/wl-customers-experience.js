const { mysqlTable, mysqlEnum, primaryKey, index, int, smallint, varchar, date, datetime } = require("drizzle-orm/mysql-core");

const wlCustomersExperience = mysqlTable("wl_customers_experience", {
	experienceId: int("experience_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	roleTitle: varchar("role_title", { length: 100 }).notNull(),
	organizationEvent: varchar("organization_event", { length: 150 }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	startDate: date("start_date", { mode: 'string' }).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	endDate: date("end_date", { mode: 'string' }),
	isCurrent: mysqlEnum("is_current", ['0','1']).default('0').notNull(),
	description: varchar({ length: 1000 }),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_experience_customer").on(table.customerId, table.sortOrder, table.startDate),
	primaryKey({ columns: [table.experienceId], name: "wl_customers_experience_experience_id"}),
]);

module.exports = { wlCustomersExperience };
