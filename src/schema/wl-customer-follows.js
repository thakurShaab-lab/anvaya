const { mysqlTable, primaryKey, index, unique, int, datetime } = require("drizzle-orm/mysql-core");
const { sql } = require("drizzle-orm");

const wlCustomerFollows = mysqlTable("wl_customer_follows", {
	followId: int("follow_id", { unsigned: true }).autoincrement().notNull(),
	followerId: int("follower_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	followingId: int("following_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	createdAt: datetime("created_at", { mode: 'string'}).default(sql`(CURRENT_TIMESTAMP)`).notNull(),
},
(table) => [
	index("idx_customer_follows_following").on(table.followingId),
	primaryKey({ columns: [table.followId], name: "wl_customer_follows_follow_id"}),
	unique("uq_customer_follow").on(table.followerId, table.followingId),
]);

module.exports = { wlCustomerFollows };
