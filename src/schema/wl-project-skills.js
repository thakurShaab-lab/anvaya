const { mysqlTable, primaryKey, index, int } = require("drizzle-orm/mysql-core");

const wlProjectSkills = mysqlTable("wl_project_skills", {
	projectId: int("project_id", { unsigned: true }).notNull().references(() => wlProjects.projectId, { onDelete: "cascade", onUpdate: "cascade" } ),
	skillId: int("skill_id", { unsigned: true }).notNull().references(() => wlTalentSkills.skillId, { onDelete: "cascade", onUpdate: "cascade" } ),
},
(table) => [
	index("idx_project_skills_skill").on(table.skillId),
	primaryKey({ columns: [table.projectId, table.skillId], name: "wl_project_skills_project_id_skill_id"}),
]);

module.exports = { wlProjectSkills };
