const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, smallint, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlTalentCategories = mysqlTable("wl_talent_categories", {
	categoryId: int("category_id", { unsigned: true }).autoincrement().notNull(),
	categoryName: varchar("category_name", { length: 100 }).notNull(),
	categoryIcon: varchar("category_icon", { length: 255 }),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_talent_category_status_sort").on(table.status, table.sortOrder),
	primaryKey({ columns: [table.categoryId], name: "wl_talent_categories_category_id"}),
	unique("uq_talent_category_name").on(table.categoryName),
]);

module.exports = { wlTalentCategories };
