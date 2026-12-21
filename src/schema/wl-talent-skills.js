const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, smallint, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlTalentSkills = mysqlTable("wl_talent_skills", {
	skillId: int("skill_id", { unsigned: true }).autoincrement().notNull(),
	categoryId: int("category_id", { unsigned: true }).notNull().references(() => wlTalentCategories.categoryId, { onDelete: "restrict", onUpdate: "cascade" } ),
	skillName: varchar("skill_name", { length: 100 }).notNull(),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_talent_skill_category_status_sort").on(table.categoryId, table.status, table.sortOrder),
	primaryKey({ columns: [table.skillId], name: "wl_talent_skills_skill_id"}),
	unique("uq_talent_skill_category_name").on(table.categoryId, table.skillName),
]);

module.exports = { wlTalentSkills };
