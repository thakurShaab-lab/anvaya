const { mysqlTable, primaryKey, index, unique, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlCommentLikes = mysqlTable("wl_comment_likes", {
	likeId: int("like_id", { unsigned: true }).autoincrement().notNull(),
	commentId: int("comment_id", { unsigned: true }).notNull().references(() => wlPostComments.commentId, { onDelete: "cascade", onUpdate: "cascade" } ),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_comment_likes_customer").on(table.customerId),
	primaryKey({ columns: [table.likeId], name: "wl_comment_likes_like_id"}),
	unique("uq_comment_like").on(table.commentId, table.customerId),
]);

module.exports = { wlCommentLikes };
