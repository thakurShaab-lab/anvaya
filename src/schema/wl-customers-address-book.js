const { mysqlTable, mysqlEnum, primaryKey, index, int, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlCustomersAddressBook = mysqlTable("wl_customers_address_book", {
	addressId: int("address_id", { unsigned: true }).autoincrement().notNull(),
	customerId: int("customer_id", { unsigned: true }).notNull().references(() => wlCustomers.customerId, { onDelete: "cascade", onUpdate: "cascade" } ),
	firstName: varchar("first_name", { length: 50 }).notNull(),
	lastName: varchar("last_name", { length: 50 }).default('').notNull(),
	address: varchar({ length: 255 }).notNull(),
	landmark: varchar({ length: 150 }),
	mobile: varchar({ length: 32 }).notNull(),
	altMobile: varchar("alt_mobile", { length: 32 }),
	zipcode: varchar({ length: 20 }).notNull(),
	city: varchar({ length: 100 }),
	state: varchar({ length: 100 }),
	country: varchar({ length: 100 }).notNull(),
	addressType: mysqlEnum("address_type", ['Bill','Ship']).default('Ship').notNull(),
	defaultStatus: mysqlEnum("default_status", ['Y','N']).default('N').notNull(),
	recivDate: datetime("reciv_date", { mode: 'string'}).notNull(),
},
(table) => [
	index("idx_address_customer").on(table.customerId, table.addressType, table.defaultStatus),
	primaryKey({ columns: [table.addressId], name: "wl_customers_address_book_address_id"}),
]);

module.exports = { wlCustomersAddressBook };
