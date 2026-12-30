const { mysqlTable, mysqlEnum, primaryKey, index, int, varchar, text, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlPosts = mysqlTable("wl_posts", {
	postId: int("post_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	description: text(),
	location: varchar({ length: 150 }),
	visibility: mysqlEnum(['public','followers_only','only_me']).default('public').notNull(),
	status: mysqlEnum(['0','1']).default('1').notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_posts_customer").on(table.customerId, table.status, table.createdAt),
	index("idx_posts_visibility").on(table.visibility, table.status, table.createdAt),
	primaryKey({ columns: [table.postId], name: "wl_posts_post_id"}),
]);

module.exports = { wlPosts };
