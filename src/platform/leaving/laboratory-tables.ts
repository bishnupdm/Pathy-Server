import type { EntityManager } from "typeorm";

export interface LaboratoryTable {
  name: string;
  columns: string[];
}

/**
 * What the business selling this keeps of a laboratory it has erased: that it
 * was here, what it paid, and what it agreed to. No patient is in any of them.
 */
const KEPT = new Set([
  "laboratory_closures",
  "legal_acceptances",
  "platform_audit_logs",
  "platform_invoices",
]);
/** Erased, and no use to anybody in an export. */
const NOT_EXPORTED = new Set([
  "data_exports",
  // Its pictures, which are downloaded as pictures.
  "file_contents",
  "lab_signups",
  "number_counters",
  "platform_announcements",
  "platform_emails",
]);
const SECRET = /hash|secret|token/;

/**
 * Every table holding something of a laboratory's, asked of the database
 * itself: one added next year is exported and erased without anybody
 * remembering to add it here.
 */
async function laboratoryTables(manager: EntityManager): Promise<LaboratoryTable[]> {
  const tables = await manager.query<LaboratoryTable[]>(
    `SELECT c."table_name" AS "name",
            array_agg(c."column_name"::text ORDER BY c."ordinal_position") AS "columns"
       FROM "information_schema"."columns" c
       JOIN "information_schema"."tables" t USING ("table_schema", "table_name")
      WHERE c."table_schema" = current_schema() AND t."table_type" = 'BASE TABLE'
      GROUP BY c."table_name" HAVING bool_or(c."column_name" = 'tenant_id')
      ORDER BY c."table_name"`,
  );
  return tables.filter((table) => !KEPT.has(table.name));
}

export async function exportedTables(manager: EntityManager): Promise<LaboratoryTable[]> {
  const tables = await laboratoryTables(manager);
  return tables
    .filter((table) => !NOT_EXPORTED.has(table.name))
    .map(({ name, columns }) => ({ name, columns: columns.filter((one) => !SECRET.test(one)) }));
}

/** Everything of one laboratory's, whatever points at what. */
export async function deleteLaboratoryRows(
  manager: EntityManager,
  tenantId: string,
): Promise<void> {
  // A report names its newest version and each version names its report. The
  // one loop there is, opened here.
  await manager.query(`UPDATE "reports" SET "current_version_id" = NULL WHERE "tenant_id" = $1`, [
    tenantId,
  ]);
  const links = await manager.query<{ child: string; parent: string }[]>(
    `SELECT DISTINCT c."relname" AS "child", p."relname" AS "parent"
       FROM "pg_constraint" k
       JOIN "pg_class" c ON c."oid" = k."conrelid" JOIN "pg_class" p ON p."oid" = k."confrelid"
      WHERE k."contype" = 'f' AND k."connamespace" = current_schema()::regnamespace
        AND k."conrelid" <> k."confrelid"
        AND NOT (c."relname" = 'reports' AND p."relname" = 'report_versions')`,
  );

  let left = (await laboratoryTables(manager)).map((table) => table.name);
  while (left.length > 0) {
    const free = left.filter(
      (table) => !links.some(({ child, parent }) => parent === table && left.includes(child)),
    );
    if (free.length === 0) throw new Error(`These point at each other: ${left.join(", ")}`);
    for (const table of free) {
      // The name came from the database's own list of its tables.
      await manager.query(`DELETE FROM "${table}" WHERE "tenant_id" = $1`, [tenantId]);
    }
    left = left.filter((table) => !free.includes(table));
  }
}
