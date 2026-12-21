const { mysqlTable, primaryKey, index, unique, int, tinyint, smallint, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlAdmin = mysqlTable("wl_admin", {
	adminId: int("admin_id", { unsigned: true }).autoincrement().notNull(),
	adminType: tinyint("admin_type", { unsigned: true }).default(2).notNull(),
	adminName: varchar("admin_name", { length: 100 }).notNull(),
	adminUsername: varchar("admin_username", { length: 50 }).notNull(),
	adminEmail: varchar("admin_email", { length: 191 }).notNull(),
	phone: varchar({ length: 20 }),
	passwordHash: varchar("password_hash", { length: 255 }).notNull(),
	adminPassword: varchar("admin_password", { length: 255 }),
	status: tinyint({ unsigned: true }).default(1).notNull(),
	lastLoginAt: datetime("last_login_at", { mode: 'string'}),
	lastLoginIp: varchar("last_login_ip", { length: 45 }),
	failedAttempts: smallint("failed_attempts", { unsigned: true }).default(0).notNull(),
	lockedUntil: datetime("locked_until", { mode: 'string'}),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
	updatedAt: datetime("updated_at", { mode: 'string'}).notNull(),
},
(table) => [
	index("idx_admin_status").on(table.status),
	index("idx_admin_type").on(table.adminType),
	primaryKey({ columns: [table.adminId], name: "wl_admin_admin_id"}),
	unique("uq_admin_email").on(table.adminEmail),
	unique("uq_admin_username").on(table.adminUsername),
]);

module.exports = { wlAdmin };
