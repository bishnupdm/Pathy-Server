import type { EntityManager } from "typeorm";

/** The same record in the new laboratory: found by its code, which both have. */
const byCode = (table: string, column: string): string =>
  `SELECT n."id" FROM "${table}" o JOIN "${table}" n ON n."code" = o."code" AND n."tenant_id" = $2
    WHERE o."id" = s."${column}" AND o."tenant_id" = $1`;

const PARAMETER = `
  SELECT np."id" FROM "test_parameters" op
    JOIN "tests" o ON o."id" = op."test_id"
    JOIN "tests" n ON n."code" = o."code" AND n."tenant_id" = $2
    JOIN "test_parameters" np ON np."test_id" = n."id" AND np."code" = op."code"
   WHERE op."id" = s."test_parameter_id" AND op."tenant_id" = $1`;

const IN_USE = `s."status" = 'ACTIVE'`;
/** Also a retired one that a test still names, or the test would lose it. */
const inUseBy = (column: string) => `(${IN_USE} OR EXISTS (
  SELECT 1 FROM "tests" x WHERE x."${column}" = s."id" AND x."status" = 'ACTIVE'))`;

interface Copy {
  readonly table: string;
  readonly columns: readonly string[];
  /** Columns that name another record, and how to find the new laboratory's own. */
  readonly links?: Readonly<Record<string, { find: string; optional?: boolean }>>;
  readonly where?: string;
}

/** In order: each names only what is above it. */
const COPIES: readonly Copy[] = [
  {
    table: "departments",
    columns: ["name", "code", "status"],
    where: inUseBy("department_id"),
  },
  {
    table: "sample_types",
    columns: ["name", "code", "description", "status"],
    where: inUseBy("sample_type_id"),
  },
  {
    table: "containers",
    columns: ["name", "code", "description", "status"],
    where: inUseBy("container_id"),
  },
  {
    table: "organisms",
    columns: ["name", "code", "gram_stain", "description", "status"],
    where: IN_USE,
  },
  {
    table: "antibiotics",
    columns: ["name", "code", "antibiotic_class", "description", "display_order", "status"],
    where: IN_USE,
  },
  {
    table: "narrative_templates",
    columns: [
      "name",
      "code",
      "gross_description",
      "microscopy",
      "impression",
      "note",
      "description",
      "status",
    ],
    links: { sample_type_id: { find: byCode("sample_types", "sample_type_id"), optional: true } },
    where: IN_USE,
  },
  {
    table: "tests",
    columns: [
      "name",
      "code",
      "description",
      "result_type",
      "method",
      "requires_specimen",
      "price",
      "turnaround_time",
      "status",
    ],
    links: {
      department_id: { find: byCode("departments", "department_id"), optional: true },
      sample_type_id: { find: byCode("sample_types", "sample_type_id"), optional: true },
      container_id: { find: byCode("containers", "container_id"), optional: true },
    },
    where: IN_USE,
  },
  {
    table: "test_parameters",
    columns: ["name", "code", "data_type", "unit", "is_calculated", "formula", "display_order"],
    links: { test_id: { find: byCode("tests", "test_id") } },
  },
  {
    table: "test_parameter_options",
    columns: ["value", "label", "display_order"],
    links: { test_parameter_id: { find: PARAMETER } },
  },
  {
    table: "reference_ranges",
    columns: [
      "gender",
      "age_min",
      "age_max",
      "age_unit",
      "low_value",
      "high_value",
      "critical_low",
      "critical_high",
      "effective_from",
      "effective_to",
    ],
    links: { test_parameter_id: { find: PARAMETER } },
    // A range that was replaced explains old results, and there are none here.
    where: `(s."effective_to" IS NULL OR s."effective_to" > now())`,
  },
  {
    table: "test_templates",
    columns: ["kind", "title", "body", "display_order"],
    links: { test_id: { find: byCode("tests", "test_id") } },
  },
  {
    table: "packages",
    columns: ["name", "code", "description", "price", "status"],
    // Its price is for all of its tests, so it is not copied short of one.
    where: `${IN_USE} AND NOT EXISTS (
      SELECT 1 FROM "package_tests" i JOIN "tests" x ON x."id" = i."test_id"
       WHERE i."package_id" = s."id" AND x."status" <> 'ACTIVE')`,
  },
  {
    table: "package_tests",
    columns: [],
    links: {
      package_id: { find: byCode("packages", "package_id") },
      test_id: { find: byCode("tests", "test_id") },
    },
  },
];

function statementFor({ table, columns, links = {}, where }: Copy): string {
  const linked = Object.entries(links);
  const into = ["tenant_id", ...linked.map(([column]) => column), ...columns];
  const from = [
    "$2::uuid",
    ...linked.map(([column]) => `"to_${column}"."id"`),
    ...columns.map((column) => `s."${column}"`),
  ];
  // Two of a laboratory's records never share a code, except parameters: theirs
  // are unique within a test, and every test here is new.
  const hasCode = columns.includes("code") && !("test_id" in links);
  // A record added while this runs has no counterpart yet, and is left out.
  const joins = linked.map(
    ([column, { find, optional }]) =>
      `${optional ? "LEFT JOIN" : "JOIN"} LATERAL (${find}) "to_${column}" ON true`,
  );
  return `INSERT INTO "${table}" (${into.map((column) => `"${column}"`).join(", ")})
          SELECT ${from.join(", ")} FROM "${table}" s ${joins.join(" ")}
           WHERE s."tenant_id" = $1 ${where === undefined ? "" : `AND ${where}`}
          ${hasCode ? `ON CONFLICT ("tenant_id", "code") DO NOTHING` : ""}`;
}

/**
 * Copies one test list to where there is none: the tests in use with their
 * parameters, normal ranges, prices and specimens, and the packages.
 *
 * **Copied, never shared.** Every row belongs to its new place from then on, so
 * what either one changes later is seen by nobody else. No patient, case, person
 * or picture is read. It crosses from one tenant to another, which
 * `TenantScopedRepository` exists to prevent, so one of the two is always the
 * master list, and no laboratory can ask for it.
 *
 * A department or a tube it already has under the same code is used as it is.
 * Call it inside a transaction. How many tests it has now, or null, with nothing
 * done, when it had some already.
 */
export async function copyCatalogue(
  manager: EntityManager,
  fromTenantId: string,
  toTenantId: string,
): Promise<number | null> {
  const testsNow = async () =>
    (
      await manager.query<{ tests: number }[]>(
        `SELECT count(*)::int AS "tests" FROM "tests" WHERE "tenant_id" = $1`,
        [toTenantId],
      )
    )[0]?.tests ?? 0;

  if ((await testsNow()) > 0) return null;
  for (const copy of COPIES) await manager.query(statementFor(copy), [fromTenantId, toTenantId]);
  return testsNow();
}
