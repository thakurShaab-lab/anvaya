const { mysqlTable, mysqlEnum, primaryKey, index, unique, int, tinyint, decimal, varchar, text, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlProjectApplications = mysqlTable("wl_project_applications", {
	applicationId: int("application_id", { unsigned: true }).autoincrement().notNull(),
	projectId: int("project_id", { unsigned: true }).notNull().references(() => wlProjects.projectId, { onDelete: "cascade", onUpdate: "cascade" } ),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	// draft = Apply for Audition not submitted yet (hidden from the organization and from counts)
	status: mysqlEnum(['draft','applied','under_review','shortlisted','selected','rejected']).default('applied').notNull(),
	score: decimal({ precision: 3, scale: 1, unsigned: true }),
	// Results: winner / runner up (selected applicants) and the judges' feedback
	resultPosition: mysqlEnum("result_position", ['winner','runner_up']),
	resultFeedback: text("result_feedback"),
	applicationFee: decimal("application_fee", { precision: 10, scale: 2 }).default('0.00').notNull(),
	// wl_site_settings.platform_fee at the time of submitting
	platformFee: decimal("platform_fee", { precision: 10, scale: 2 }).default('0.00').notNull(),
	gstPercent: decimal("gst_percent", { precision: 5, scale: 2 }).default('0.00').notNull(),
	gstAmount: decimal("gst_amount", { precision: 10, scale: 2 }).default('0.00').notNull(),
	totalAmount: decimal("total_amount", { precision: 10, scale: 2 }).default('0.00').notNull(),
	paymentStatus: mysqlEnum("payment_status", ['free','pending','paid']).default('free').notNull(),
	// Apply for Audition: Details step (saved on the application only) and the YouTube link of the Media step
	fullName: varchar("full_name", { length: 100 }),
	categoryId: int("category_id", { unsigned: true }),
	age: tinyint({ unsigned: true }),
	location: varchar({ length: 150 }),
	phone: varchar({ length: 20 }),
	email: varchar({ length: 120 }),
	youtubeLink: varchar("youtube_link", { length: 255 }),
	appliedAt: datetime("applied_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_project_applications_customer").on(table.customerId),
	index("idx_project_applications_status").on(table.projectId, table.status),
	primaryKey({ columns: [table.applicationId], name: "wl_project_applications_application_id"}),
	unique("uq_project_application").on(table.projectId, table.customerId),
]);

module.exports = { wlProjectApplications };
