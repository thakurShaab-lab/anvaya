const { mysqlTable, mysqlEnum, primaryKey, index, int, varchar, text, datetime } = require("drizzle-orm/mysql-core");

const wlFaq = mysqlTable("wl_faq", {
	faqId: int("faq_id", { unsigned: true }).autoincrement().notNull(),
	faqQuestion: varchar("faq_question", { length: 225 }).notNull(),
	faqAnswer: text("faq_answer").notNull(),
	isGeneral: mysqlEnum("is_general", ['0','1']).default('1'),
	sortOrder: int("sort_order", { unsigned: true }).default(0).notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	faqDateAdded: datetime("faq_date_added", { mode: 'string'}).notNull(),
},
(table) => [
	index("idx_faq_status_order").on(table.status, table.sortOrder),
	primaryKey({ columns: [table.faqId], name: "wl_faq_faq_id"}),
]);

module.exports = { wlFaq };
