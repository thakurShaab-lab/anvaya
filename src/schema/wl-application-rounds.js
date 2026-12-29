const { mysqlTable, mysqlEnum, primaryKey, unique, int, tinyint, decimal, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

// An applicant's audition round: scheduled, completed (score / remarks) or absent. Linked to wl_project_rounds by
// round_number, because editing a project's rounds re-creates them. A round with no row is "Upcoming".
const wlApplicationRounds = mysqlTable("wl_application_rounds", {
	applicationRoundId: int("application_round_id", { unsigned: true }).autoincrement().notNull(),
	applicationId: int("application_id", { unsigned: true }).notNull(),
	roundNumber: tinyint("round_number", { unsigned: true }).notNull(),
	status: mysqlEnum(['scheduled','completed','absent']).default('scheduled').notNull(),
	score: decimal({ precision: 3, scale: 1, unsigned: true }),
	remarks: varchar({ length: 500 }),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	primaryKey({ columns: [table.applicationRoundId], name: "wl_application_rounds_application_round_id"}),
	unique("uq_application_round").on(table.applicationId, table.roundNumber),
]);

module.exports = { wlApplicationRounds };
