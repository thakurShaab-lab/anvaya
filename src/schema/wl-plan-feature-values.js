const { mysqlTable, mysqlEnum, primaryKey, index, foreignKey, int, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlPlanFeatureValues = mysqlTable("wl_plan_feature_values", {
	planId: int("plan_id", { unsigned: true }).notNull(),
	featureId: int("feature_id", { unsigned: true }).notNull(),
	customerType: mysqlEnum("customer_type", ['1','2']).notNull(),
	isEnabled: mysqlEnum("is_enabled", ['0','1']).default('0').notNull(),
	limitValue: int("limit_value", { unsigned: true }),
	displayValue: varchar("display_value", { length: 50 }),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_pfv_feature").on(table.featureId, table.customerType),
	index("idx_pfv_plan_type").on(table.planId, table.customerType),
	foreignKey({
			columns: [table.featureId, table.customerType],
			foreignColumns: [wlPlanFeatures.featureId, wlPlanFeatures.customerType],
			name: "fk_pfv_feature"
		}).onUpdate("cascade").onDelete("restrict"),
	foreignKey({
			columns: [table.planId, table.customerType],
			foreignColumns: [wlPlans.planId, wlPlans.customerType],
			name: "fk_pfv_plan"
		}).onUpdate("cascade").onDelete("cascade"),
	primaryKey({ columns: [table.planId, table.featureId], name: "wl_plan_feature_values_plan_id_feature_id"}),
]);

module.exports = { wlPlanFeatureValues };
