const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, smallint, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlSpecializations = mysqlTable("wl_specializations", {
	specializationId: int("specialization_id", { unsigned: true }).autoincrement().notNull(),
	specializationName: varchar("specialization_name", { length: 100 }).notNull(),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_specialization_status_sort").on(table.status, table.sortOrder),
	primaryKey({ columns: [table.specializationId], name: "wl_specializations_specialization_id"}),
	unique("uq_specialization_name").on(table.specializationName),
]);

module.exports = { wlSpecializations };
