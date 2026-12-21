const { mysqlTable, mysqlEnum, primaryKey, index, int, tinyint, varchar, datetime } = require("drizzle-orm/mysql-core");

const wlPostMedia = mysqlTable("wl_post_media", {
	postMediaId: int("post_media_id", { unsigned: true }).autoincrement().notNull(),
	postId: int("post_id", { unsigned: true }).notNull(),
	// 0 = image, 1 = video
	mediaType: mysqlEnum("media_type", ['0','1']).notNull(),
	fileName: varchar("file_name", { length: 255 }).notNull(),
	sortOrder: tinyint("sort_order", { unsigned: true }).default(0).notNull(),
	createdAt: datetime("created_at", { mode: 'string'}).notNull(),
},
(table) => [
	index("idx_post_media_post").on(table.postId, table.sortOrder),
	primaryKey({ columns: [table.postMediaId], name: "wl_post_media_post_media_id"}),
]);

module.exports = { wlPostMedia };
