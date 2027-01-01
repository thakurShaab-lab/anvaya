const { mysqlTable, primaryKey, index, unique, int, datetime } = require("drizzle-orm/mysql-core");

const wlCouponMembers = mysqlTable("wl_coupon_members", {
	id: int({ unsigned: true }).autoincrement().notNull(),
	couponId: int("coupon_id", { unsigned: true }).notNull().references(() => wlCoupons.couponId, { onDelete: "cascade", onUpdate: "cascade" } ),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
},
(table) => [
	index("idx_coupon_member_customer").on(table.customerId),
	primaryKey({ columns: [table.id], name: "wl_coupon_members_id"}),
	unique("uq_coupon_member").on(table.couponId, table.customerId),
]);

module.exports = { wlCouponMembers };
