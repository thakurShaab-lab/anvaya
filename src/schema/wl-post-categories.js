const { mysqlTable, primaryKey, index, int } = require("drizzle-orm/mysql-core");

const wlPostCategories = mysqlTable("wl_post_categories", {
	postId: int("post_id", { unsigned: true }).notNull().references(() => wlPosts.postId, { onDelete: "cascade", onUpdate: "cascade" } ),
	categoryId: int("category_id", { unsigned: true }).notNull().references(() => wlTalentCategories.categoryId, { onDelete: "cascade", onUpdate: "cascade" } ),
},
(table) => [
	index("idx_post_categories_category").on(table.categoryId),
	primaryKey({ columns: [table.postId, table.categoryId], name: "wl_post_categories_post_id_category_id"}),
]);

module.exports = { wlPostCategories };
