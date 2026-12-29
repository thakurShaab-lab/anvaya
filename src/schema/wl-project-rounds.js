const { mysqlTable, mysqlEnum, primaryKey, unique, int, tinyint, smallint, varchar, text, date, time, datetime, json } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlProjectRounds = mysqlTable("wl_project_rounds", {
	roundId: int("round_id", { unsigned: true }).autoincrement().notNull(),
	projectId: int("project_id", { unsigned: true }).notNull().references(() => wlProjects.projectId, { onDelete: "cascade", onUpdate: "cascade" } ),
	roundNumber: tinyint("round_number", { unsigned: true }).notNull(),
	roundName: varchar("round_name", { length: 100 }).notNull(),
	// Audition Details: e.g. "Video review"
	roundType: varchar("round_type", { length: 100 }),
	mode: mysqlEnum(['online','in_person']).notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	roundDate: date("round_date", { mode: 'string' }).notNull(),
	startTime: time("start_time"),
	reportingTime: time("reporting_time"),
	city: varchar({ length: 100 }),
	venue: varchar({ length: 255 }),
	durationMinutes: smallint("duration_minutes", { unsigned: true }).notNull(),
	slots: smallint({ unsigned: true }),
	judges: tinyint({ unsigned: true }).default(1).notNull(),
	instructions: text(),
	// ["Original ID proof", "Audition pass (in app)"]
	documentsToCarry: json("documents_to_carry"),
	contactName: varchar("contact_name", { length: 100 }),
	contactRole: varchar("contact_role", { length: 100 }),
	contactPhone: varchar("contact_phone", { length: 20 }),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	primaryKey({ columns: [table.roundId], name: "wl_project_rounds_round_id"}),
	unique("uq_project_round_number").on(table.projectId, table.roundNumber),
]);

module.exports = { wlProjectRounds };
