const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, smallint, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlLanguages = mysqlTable("wl_languages", {
	languageId: int("language_id", { unsigned: true }).autoincrement().notNull(),
	languageName: varchar("language_name", { length: 60 }).notNull(),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_language_status_sort").on(table.status, table.sortOrder),
	primaryKey({ columns: [table.languageId], name: "wl_languages_language_id"}),
	unique("uq_language_name").on(table.languageName),
]);

module.exports = { wlLanguages };
