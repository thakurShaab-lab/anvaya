const { mysqlTable, primaryKey, int, bigint, varchar } = require("drizzle-orm/mysql-core");

const migrations = mysqlTable("migrations", {
	id: bigint({ mode: "number", unsigned: true }).autoincrement().notNull(),
	version: varchar({ length: 255 }).notNull(),
	class: varchar({ length: 255 }).notNull(),
	group: varchar({ length: 255 }).notNull(),
	namespace: varchar({ length: 255 }).notNull(),
	time: int().notNull(),
	batch: int({ unsigned: true }).notNull(),
},
(table) => [
	primaryKey({ columns: [table.id], name: "migrations_id"}),
]);

module.exports = { migrations };
