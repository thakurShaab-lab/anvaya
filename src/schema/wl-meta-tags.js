const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, varchar } = require("drizzle-orm/mysql-core");

const wlMetaTags = mysqlTable("wl_meta_tags", {
	metaId: int("meta_id").autoincrement().notNull(),
	isFixed: mysqlEnum("is_fixed", ['Y','N']).default('N').notNull(),
	entityType: varchar("entity_type", { length: 80 }),
	entityId: int("entity_id").default(0).notNull(),
	pageUrl: varchar("page_url", { length: 200 }).notNull(),
	metaTitle: varchar("meta_title", { length: 450 }).notNull(),
	metaDescription: varchar("meta_description", { length: 650 }).notNull(),
	metaKeyword: varchar("meta_keyword", { length: 450 }),
	status: mysqlEnum(['0','1']).default('1').notNull(),
},
(table) => [
	index("entity_id").on(table.entityId),
	index("entity_type").on(table.entityType),
	index("idx_meta_entity").on(table.entityType, table.entityId),
	primaryKey({ columns: [table.metaId], name: "wl_meta_tags_meta_id"}),
	unique("uq_meta_page_url").on(table.pageUrl),
]);

module.exports = { wlMetaTags };
