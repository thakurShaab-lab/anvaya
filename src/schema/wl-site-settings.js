const { mysqlTable, primaryKey, index, int, varchar, text, datetime } = require("drizzle-orm/mysql-core");

const wlSiteSettings = mysqlTable("wl_site_settings", {
	settingKey: varchar("setting_key", { length: 64 }).notNull(),
	settingValue: text("setting_value"),
	updatedAt: datetime("updated_at", { mode: 'string'}).notNull(),
	updatedBy: int("updated_by", { unsigned: true }),
},
(table) => [
	index("idx_settings_updated_by").on(table.updatedBy),
	primaryKey({ columns: [table.settingKey], name: "wl_site_settings_setting_key"}),
]);

module.exports = { wlSiteSettings };
