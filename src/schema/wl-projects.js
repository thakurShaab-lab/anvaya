const { mysqlTable, mysqlEnum, primaryKey, index, int, tinyint, smallint, decimal, varchar, text, date, datetime, json } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlProjects = mysqlTable("wl_projects", {
	projectId: int("project_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	coverImage: varchar("cover_image", { length: 255 }),
	projectName: varchar("project_name", { length: 150 }).notNull(),
	categoryId: int("category_id", { unsigned: true }).notNull().references(() => wlTalentCategories.categoryId, { onDelete: "restrict", onUpdate: "cascade" } ),
	description: text(),
	openings: smallint({ unsigned: true }),
	openingsRole: varchar("openings_role", { length: 50 }),
	locationType: mysqlEnum("location_type", ['in_person','online','hybrid']),
	city: varchar({ length: 100 }),
	state: varchar({ length: 100 }),
	venue: varchar({ length: 255 }),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	startDate: date("start_date", { mode: 'string' }),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	endDate: date("end_date", { mode: 'string' }),
	applicationDeadline: datetime("application_deadline", { mode: 'string'}),
	minAge: tinyint("min_age", { unsigned: true }),
	maxAge: tinyint("max_age", { unsigned: true }),
	gender: mysqlEnum(['any','female','male','other']).default('any').notNull(),
	minExperienceYears: tinyint("min_experience_years", { unsigned: true }).default(0).notNull(),
	restrictToSouthIndia: mysqlEnum("restrict_to_south_india", ['0','1']).default('0').notNull(),
	otherCriteria: text("other_criteria"),
	scoringCriteria: json("scoring_criteria"),
	rules: text(),
	isPaid: mysqlEnum("is_paid", ['0','1']),
	applicationFee: decimal("application_fee", { precision: 10, scale: 2 }).default('0.00').notNull(),
	refundIfRejected: mysqlEnum("refund_if_rejected", ['0','1']).default('0').notNull(),
	talentPayment: decimal("talent_payment", { precision: 10, scale: 2 }),
	status: mysqlEnum(['draft','published','closed']).default('draft').notNull(),
	publishedAt: datetime("published_at", { mode: 'string'}),
	// Results screens show the project only after this is set
	resultsAnnouncedAt: datetime("results_announced_at", { mode: 'string'}),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_projects_category").on(table.categoryId),
	index("idx_projects_customer_status").on(table.customerId, table.status),
	index("idx_projects_status_deadline").on(table.status, table.applicationDeadline),
	primaryKey({ columns: [table.projectId], name: "wl_projects_project_id"}),
]);

module.exports = { wlProjects };
