const { mysqlTable, primaryKey, index, unique, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

// customer_id liked comment_id (one like per customer and comment)
const wlCommentLikes = mysqlTable("wl_comment_likes", {
	likeId: int("like_id", { unsigned: true }).autoincrement().notNull(),
	commentId: int("comment_id", { unsigned: true }).notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_comment_likes_customer").on(table.customerId),
	primaryKey({ columns: [table.likeId], name: "wl_comment_likes_like_id"}),
	unique("uq_comment_like").on(table.commentId, table.customerId),
]);

module.exports = { wlCommentLikes };
