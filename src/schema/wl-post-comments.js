const { mysqlTable, primaryKey, index, foreignKey, int, varchar, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlPostComments = mysqlTable("wl_post_comments", {
	commentId: int("comment_id", { unsigned: true }).autoincrement().notNull(),
	postId: int("post_id", { unsigned: true }).notNull().references(() => wlPosts.postId, { onDelete: "cascade", onUpdate: "cascade" } ),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	parentCommentId: int("parent_comment_id", { unsigned: true }),
	comment: varchar({ length: 2200 }).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	index("idx_post_comments_customer").on(table.customerId),
	index("idx_post_comments_parent").on(table.parentCommentId, table.commentId),
	index("idx_post_comments_post").on(table.postId, table.parentCommentId, table.commentId),
	foreignKey({
			columns: [table.parentCommentId],
			foreignColumns: [table.commentId],
			name: "fk_post_comments_parent"
		}).onUpdate("cascade").onDelete("cascade"),
	primaryKey({ columns: [table.commentId], name: "wl_post_comments_comment_id"}),
]);

module.exports = { wlPostComments };
