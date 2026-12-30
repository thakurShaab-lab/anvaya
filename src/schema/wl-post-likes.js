const { mysqlTable, primaryKey, index, unique, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlPostLikes = mysqlTable("wl_post_likes", {
	likeId: int("like_id", { unsigned: true }).autoincrement().notNull(),
	postId: int("post_id", { unsigned: true }).notNull().references(() => wlPosts.postId, { onDelete: "cascade", onUpdate: "cascade" } ),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_post_likes_customer").on(table.customerId),
	primaryKey({ columns: [table.likeId], name: "wl_post_likes_like_id"}),
	unique("uq_post_like").on(table.postId, table.customerId),
]);

module.exports = { wlPostLikes };
