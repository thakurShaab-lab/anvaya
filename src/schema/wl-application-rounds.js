const { mysqlTable, mysqlEnum, primaryKey, unique, int, tinyint, decimal, varchar, date, time, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlApplicationRounds = mysqlTable("wl_application_rounds", {
	applicationRoundId: int("application_round_id", { unsigned: true }).autoincrement().notNull(),
	applicationId: int("application_id", { unsigned: true }).notNull().references(() => wlProjectApplications.applicationId, { onDelete: "cascade", onUpdate: "cascade" } ),
	roundNumber: tinyint("round_number", { unsigned: true }).notNull(),
	// Audition slot (calendar); slot_date NULL = the round date
	slotDate: date("slot_date", { mode: 'string' }),
	slotTime: time("slot_time"),
	status: mysqlEnum(['scheduled','completed','absent']).default('scheduled').notNull(),
	inviteStatus: mysqlEnum("invite_status", ['not_notified','notified','confirmed','reschedule_requested']).default('not_notified').notNull(),
	rescheduleNote: varchar("reschedule_note", { length: 500 }),
	notifiedAt: datetime("notified_at", { mode: 'string'}),
	respondedAt: datetime("responded_at", { mode: 'string'}),
	score: decimal({ precision: 3, scale: 1, unsigned: true }),
	// Evaluation: criteria scores 0-10; score = their average
	skillScore: decimal("skill_score", { precision: 3, scale: 1, unsigned: true }),
	performanceScore: decimal("performance_score", { precision: 3, scale: 1, unsigned: true }),
	presentationScore: decimal("presentation_score", { precision: 3, scale: 1, unsigned: true }),
	creativityScore: decimal("creativity_score", { precision: 3, scale: 1, unsigned: true }),
	remarks: varchar({ length: 500 }),
	evaluatedAt: datetime("evaluated_at", { mode: 'string'}),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	primaryKey({ columns: [table.applicationRoundId], name: "wl_application_rounds_application_round_id"}),
	unique("uq_application_round").on(table.applicationId, table.roundNumber),
]);

module.exports = { wlApplicationRounds };
