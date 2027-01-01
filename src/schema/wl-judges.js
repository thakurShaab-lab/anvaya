const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, tinyint, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlJudges = mysqlTable("wl_judges", {
	judgeId: int("judge_id", { unsigned: true }).autoincrement().notNull(),
	ownerCustomerId: int("owner_customer_id", { unsigned: true }).references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	judgeName: varchar("judge_name", { length: 100 }).notNull(),
	email: varchar({ length: 150 }).notNull(),
	mobile: varchar({ length: 20 }),
	photo: varchar({ length: 255 }),
	categoryId: int("category_id", { unsigned: true }).references(() => wlTalentCategories.categoryId, { onDelete: "set null", onUpdate: "cascade" } ),
	expertise: varchar({ length: 150 }),
	experienceYears: tinyint("experience_years", { unsigned: true }),
	designation: varchar({ length: 100 }),
	isVerified: mysqlEnum("is_verified", ['0','1']).default('0').notNull(),
	joinStatus: mysqlEnum("join_status", ['1','2']).default('1').notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_judge_category").on(table.categoryId),
	index("idx_judge_owner").on(table.ownerCustomerId),
	index("idx_judge_status").on(table.status, table.isVerified),
	primaryKey({ columns: [table.judgeId], name: "wl_judges_judge_id"}),
	unique("uq_judge_email").on(table.email),
]);

module.exports = { wlJudges };
