const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, tinyint, smallint, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlExperienceLevels = mysqlTable("wl_experience_levels", {
	experienceId: int("experience_id", { unsigned: true }).autoincrement().notNull(),
	experienceLabel: varchar("experience_label", { length: 30 }).notNull(),
	minYears: tinyint("min_years", { unsigned: true }).notNull(),
	maxYears: tinyint("max_years", { unsigned: true }),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_experience_status_sort").on(table.status, table.sortOrder),
	primaryKey({ columns: [table.experienceId], name: "wl_experience_levels_experience_id"}),
	unique("uq_experience_label").on(table.experienceLabel),
]);

module.exports = { wlExperienceLevels };
