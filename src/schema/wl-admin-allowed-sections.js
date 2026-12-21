const { mysqlTable, primaryKey, index, unique, int, varchar } = require("drizzle-orm/mysql-core");

const wlAdminAllowedSections = mysqlTable("wl_admin_allowed_sections", {
	id: int().autoincrement().notNull(),
	subadminId: int("subadmin_id", { unsigned: true }).notNull().references(() => wlAdmin.adminId, { onDelete: "cascade", onUpdate: "cascade" } ),
	secParentId: int("sec_parent_id").notNull(),
	secId: int("sec_id").notNull().references(() => wlAdminSections.id, { onDelete: "cascade", onUpdate: "cascade" } ),
	permission: varchar({ length: 25 }).default('1'),
	allowCategoryIds: varchar("allow_category_ids", { length: 255 }),
},
(table) => [
	index("idx_allowed_section").on(table.secId),
	primaryKey({ columns: [table.id], name: "wl_admin_allowed_sections_id"}),
	unique("uq_allowed_admin_section").on(table.subadminId, table.secId),
]);

module.exports = { wlAdminAllowedSections };
