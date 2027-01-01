const { mysqlTable, primaryKey, unique, int, tinyint, decimal, varchar, date, datetime } = require("drizzle-orm/mysql-core");

const wlCoupons = mysqlTable("wl_coupons", {
	couponId: int("coupon_id", { unsigned: true }).autoincrement().notNull(),
	couponCode: varchar("coupon_code", { length: 50 }).notNull(),
	couponTitle: varchar("coupon_title", { length: 150 }),
	couponType: varchar("coupon_type", { length: 20 }).default('fixed').notNull(),
	couponUsage: varchar("coupon_usage", { length: 20 }).default('multiple').notNull(),
	usageLimit: int("usage_limit", { unsigned: true }).default(0).notNull(),
	perMemberLimit: int("per_member_limit", { unsigned: true }).default(1).notNull(),
	discountValue: decimal("discount_value", { precision: 10, scale: 2 }).default('0.00').notNull(),
	minAmount: decimal("min_amount", { precision: 10, scale: 2 }).default('0.00').notNull(),
	maxDiscountAmount: decimal("max_discount_amount", { precision: 10, scale: 2 }).default('0.00').notNull(),
	couponFor: varchar("coupon_for", { length: 10 }).default('all').notNull(),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	validFrom: date("valid_from", { mode: 'string' }),
	// you can use { mode: 'date' }, if you want to have Date as type for this column
	validTo: date("valid_to", { mode: 'string' }),
	status: tinyint().default(1).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}),
},
(table) => [
	primaryKey({ columns: [table.couponId], name: "wl_coupons_coupon_id"}),
	unique("coupon_code").on(table.couponCode),
]);

module.exports = { wlCoupons };
