const { mysqlTable, primaryKey, index, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

// Judges assigned to an audition round
const wlRoundJudges = mysqlTable("wl_round_judges", {
	roundId: int("round_id", { unsigned: true }).notNull(),
	judgeId: int("judge_id", { unsigned: true }).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_round_judges_judge").on(table.judgeId),
	primaryKey({ columns: [table.roundId, table.judgeId], name: "wl_round_judges_round_id_judge_id"}),
]);

module.exports = { wlRoundJudges };
