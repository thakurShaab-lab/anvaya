const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, smallint, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlPlanFeatures = mysqlTable("wl_plan_features", {
	featureId: int("feature_id", { unsigned: true }).autoincrement().notNull(),
	customerType: mysqlEnum("customer_type", ['1','2']).notNull(),
	featureKey: varchar("feature_key", { length: 50 }).notNull(),
	featureName: varchar("feature_name", { length: 100 }).notNull(),
	featureDescription: varchar("feature_description", { length: 500 }),
	valueType: mysqlEnum("value_type", ['1','2']).default('1').notNull(),
	limitUnit: varchar("limit_unit", { length: 30 }),
	sortOrder: smallint("sort_order", { unsigned: true }).default(0).notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_feature_type_status_sort").on(table.customerType, table.status, table.sortOrder),
	primaryKey({ columns: [table.featureId], name: "wl_plan_features_feature_id"}),
	unique("uq_feature_id_type").on(table.featureId, table.customerType),
	unique("uq_feature_type_key").on(table.customerType, table.featureKey),
	unique("uq_feature_type_name").on(table.customerType, table.featureName),
]);

module.exports = { wlPlanFeatures };
