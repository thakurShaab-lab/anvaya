const { mysqlTable, primaryKey, index, unique, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

// customer_id liked post_id (one like per customer and post)
const wlPostLikes = mysqlTable("wl_post_likes", {
	likeId: int("like_id", { unsigned: true }).autoincrement().notNull(),
	postId: int("post_id", { unsigned: true }).notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_post_likes_customer").on(table.customerId),
	primaryKey({ columns: [table.likeId], name: "wl_post_likes_like_id"}),
	unique("uq_post_like").on(table.postId, table.customerId),
]);

module.exports = { wlPostLikes };
