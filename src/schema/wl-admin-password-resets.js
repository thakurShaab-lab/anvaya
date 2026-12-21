const { mysqlTable, primaryKey, index, unique, int, char, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlAdminPasswordResets = mysqlTable("wl_admin_password_resets", {
	id: int({ unsigned: true }).autoincrement().notNull(),
	adminId: int("admin_id", { unsigned: true }).notNull().references(() => wlAdmin.adminId, { onDelete: "cascade", onUpdate: "cascade" } ),
	tokenHash: char("token_hash", { length: 64 }).notNull(),
	expiresAt: datetime("expires_at", { mode: 'string'}).notNull(),
	usedAt: datetime("used_at", { mode: 'string'}),
	requestIp: varchar("request_ip", { length: 45 }),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
},
(table) => [
	index("idx_admin_reset_admin").on(table.adminId, table.createdAt),
	primaryKey({ columns: [table.id], name: "wl_admin_password_resets_id"}),
	unique("uq_admin_reset_token").on(table.tokenHash),
]);

module.exports = { wlAdminPasswordResets };
