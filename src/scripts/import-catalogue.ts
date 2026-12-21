/**
 * Imports a reviewed catalogue file — tests, their parameters and their first
 * reference ranges, plus the packages assembled from them.
 *
 *   npm run catalogue:import --workspace labman-server -- <file>            # dry run
 *   npm run catalogue:import --workspace labman-server -- <file> --apply
 *   npm run catalogue:import --workspace labman-server -- <file> --tenant CODE
 *
 * ## It calls the service the API calls
 *
 * The tests half is `TestImportService.importTests` — the same validation,
 * the same one transaction, the same report (`docs/API.md` §12.1). So this
 * creates and never updates: a code that already exists is reported and left
 * exactly as it is. Nothing here re-implements a rule about what a valid
 * parameter, formula or reference range is, which is the one thing a loader
 * must not become.
 *
 * ## The packages half
 *
 * A package is assembled from tests, so it cannot be part of a payload whose
 * job is to create them — `POST /tests/import` has no notion of one and
 * ignores the key. This reads a top-level `packages` array of
 * `{ name, code, description?, price?, status?, testCodes[] }` and creates
 * each through `PackagesService`, after the tests are written, resolving
 * `testCodes` against the catalogue (including the tests the file has just
 * added). An existing package code is reported and left alone, for the same
 * reason the test importer leaves an existing test alone.
 *
 * ## Dry run is the default
 *
 * Without `--apply` the import runs every check and writes nothing, and the
 * packages are resolved and reported rather than created. Development and
 * first-run tooling, like its siblings here: loading configuration the whole
 * laboratory orders against is a decision for a person at a terminal with the
 * file in front of them.
 */
import { readFileSync } from "node:fs";

import { NestFactory } from "@nestjs/core";
import { DataSource } from "typeorm";

import { PackagesService } from "../master-data/packages.service.js";
import { TestImportService } from "../master-data/test-import.service.js";
import { AppModule } from "../app.module.js";
import { systemContext } from "../tenant/types/tenant-context.js";
import type { ImportReport } from "../master-data/test-import.service.js";

/** One package as the file states it, before the codes in it are resolved. */
interface PackagePlan {
  name: string;
  code: string;
  description?: string;
  price?: string;
  status?: "ACTIVE" | "INACTIVE";
  testCodes: string[];
}

interface Options {
  path: string;
  apply: boolean;
  tenantCode?: string;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("import-catalogue is a development tool and will not run in production.");
  }

  const options = readArguments(process.argv.slice(2));
  const content = readFileSync(options.path, "utf8");
  const format = options.path.toLowerCase().endsWith(".csv") ? "CSV" : "JSON";

  // Read before the application starts: a malformed `packages` section should
  // be reported without opening a connection, and it has to be known before
  // the tests are written so the whole file is checked as one thing.
  const packages = format === "JSON" ? readPackages(content) : [];

  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });

  try {
    const dataSource = app.get(DataSource);
    const tenant = await resolveTenant(dataSource, options.tenantCode);
    const context = systemContext(tenant.id);

    console.log(
      `${options.path} (${format}) → ${tenant.code}` +
        `${options.apply ? "" : "  — dry run, nothing will be written"}\n`,
    );

    const report = await app
      .get(TestImportService)
      .importTests(context, { format, content, dryRun: !options.apply });

    printReport(report);

    if (report.issues.length > 0) {
      console.log("\nNothing was imported. Correct the file and run it again.");
      process.exitCode = 1;
      return;
    }

    if (packages.length > 0) {
      await handlePackages(app.get(PackagesService), dataSource, context, packages, {
        apply: options.apply,
        declaredTestCodes: report.tests.map((test) => test.code),
      });
    }

    if (!options.apply) console.log("\nDry run. Re-run with --apply to write it.");
  } finally {
    await app.close();
  }
}

function readArguments(argv: readonly string[]): Options {
  let path: string | undefined;
  let apply = false;
  let tenantCode: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === undefined) continue;

    if (argument === "--apply") {
      apply = true;
    } else if (argument === "--tenant") {
      tenantCode = argv[index + 1]?.trim().toUpperCase();
      index += 1;
      if (tenantCode === undefined || tenantCode === "") {
        throw new Error("--tenant needs a laboratory code.");
      }
    } else if (argument.startsWith("--")) {
      throw new Error(`Unknown option ${argument}.`);
    } else if (path === undefined) {
      path = argument;
    } else {
      throw new Error("Only one catalogue file can be imported at a time.");
    }
  }

  if (path === undefined) {
    throw new Error(
      "Usage: import-catalogue <file.json|file.csv> [--apply] [--tenant CODE]\n" +
        "Example: npm run catalogue:import --workspace labman-server -- ../scripts/cbc-catalogue.json",
    );
  }

  return { path, apply, tenantCode };
}

/**
 * The laboratory to import into.
 *
 * Named explicitly, or the only one there is. A system with several tenants
 * and no `--tenant` is refused rather than defaulting to whichever row came
 * back first: a catalogue loaded into the wrong laboratory cannot be deleted,
 * only retired.
 */
async function resolveTenant(
  dataSource: DataSource,
  code: string | undefined,
): Promise<{ id: string; code: string }> {
  const rows = await dataSource.query<{ id: string; code: string }[]>(
    code === undefined
      ? `SELECT "id", "code" FROM "tenants" WHERE "status" = 'ACTIVE' ORDER BY "code"`
      : `SELECT "id", "code" FROM "tenants" WHERE "code" = $1`,
    code === undefined ? [] : [code],
  );

  const only = rows[0];

  if (!only) {
    throw new Error(
      code === undefined
        ? "There are no active laboratories."
        : `No laboratory has the code ${code}.`,
    );
  }

  if (rows.length > 1) {
    throw new Error(
      `There are ${String(rows.length)} laboratories (${rows
        .map((row) => row.code)
        .join(", ")}). Name one with --tenant.`,
    );
  }

  return only;
}

function printReport(report: ImportReport): void {
  const { counts } = report;

  console.log(
    `  ${String(counts.tests)} test(s), ${String(counts.parameters)} parameter(s), ` +
      `${String(counts.options)} option(s), ${String(counts.referenceRanges)} reference range(s)`,
  );

  for (const test of report.tests) {
    console.log(
      `  ${test.code.padEnd(16)} ${test.name.padEnd(32)} ` +
        `${String(test.parameters)} parameter(s), ${String(test.referenceRanges)} range(s)`,
    );
  }

  for (const warning of report.warnings) {
    console.log(`  WARNING  ${location(warning.line, warning.at)}${warning.message}`);
  }

  for (const issue of report.issues) {
    console.log(`  ISSUE    ${location(issue.line, issue.at)}${issue.message}`);
  }

  if (report.applied) console.log("\nWritten.");
}

function location(line: number | null, at: string | null): string {
  const parts = [line === null ? undefined : `line ${String(line)}`, at ?? undefined].filter(
    (part): part is string => part !== undefined,
  );

  return parts.length === 0 ? "" : `${parts.join(", ")}: `;
}

/**
 * Create the file's packages, or say what creating them would do.
 *
 * `declaredTestCodes` are the codes the import has just written — on a dry
 * run they are not in the database, and a package naming one would otherwise
 * be reported as referencing a test that does not exist.
 */
async function handlePackages(
  packages: PackagesService,
  dataSource: DataSource,
  context: ReturnType<typeof systemContext>,
  planned: readonly PackagePlan[],
  options: { apply: boolean; declaredTestCodes: readonly string[] },
): Promise<void> {
  console.log("");

  const rows = await dataSource.query<{ id: string; code: string }[]>(
    `SELECT "id", "code" FROM "tests" WHERE "tenant_id" = $1`,
    [context.tenantId],
  );
  const testIdsByCode = new Map(rows.map((row) => [row.code, row.id]));

  const existing = await dataSource.query<{ code: string }[]>(
    `SELECT "code" FROM "packages" WHERE "tenant_id" = $1`,
    [context.tenantId],
  );
  const taken = new Set(existing.map((row) => row.code));

  for (const entry of planned) {
    const label = `  ${entry.code.padEnd(16)} ${entry.name.padEnd(32)}`;

    if (taken.has(entry.code)) {
      console.log(`${label} already exists, left as it is`);
      continue;
    }

    const unknown = entry.testCodes.filter(
      (code) => !testIdsByCode.has(code) && !options.declaredTestCodes.includes(code),
    );

    if (unknown.length > 0) {
      console.log(`${label} REFUSED  no test has the code ${unknown.join(", ")}`);
      process.exitCode = 1;
      continue;
    }

    if (!options.apply) {
      console.log(`${label} would be created with ${entry.testCodes.join(" + ")}`);
      continue;
    }

    const testIds = entry.testCodes.map((code) => {
      const id = testIdsByCode.get(code);
      if (id === undefined) throw new Error(`No test has the code ${code}.`);
      return id;
    });

    await packages.create(context, {
      name: entry.name,
      code: entry.code,
      ...(entry.description === undefined ? {} : { description: entry.description }),
      ...(entry.price === undefined ? {} : { price: entry.price }),
      ...(entry.status === undefined ? {} : { status: entry.status }),
      testIds,
    });

    console.log(`${label} created with ${entry.testCodes.join(" + ")}`);
  }
}

/**
 * The file's `packages` array, refusing anything it cannot read.
 *
 * Unknown keys are refused rather than ignored, for the reason `docs/API.md`
 * §12.1 refuses an unrecognised CSV column: a misspelt `testCodes` that was
 * quietly dropped would create an empty package, which cannot be ordered.
 */
function readPackages(content: string): PackagePlan[] {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    // The importer reports a malformed file with the parser's own words.
    return [];
  }

  if (!isRecord(parsed) || parsed.packages === undefined) return [];

  if (!Array.isArray(parsed.packages)) {
    throw new Error("packages must be an array.");
  }

  return parsed.packages.map((entry: unknown, index): PackagePlan => {
    const at = `package ${String(index + 1)}`;

    if (!isRecord(entry)) throw new Error(`${at}: each package must be an object.`);

    for (const key of Object.keys(entry)) {
      if (!PACKAGE_KEYS.has(key)) throw new Error(`${at}: unrecognised key "${key}".`);
    }

    const name = stringOf(entry.name, `${at}: name`);
    const code = stringOf(entry.code, `${at}: code`).toUpperCase();
    const testCodes = entry.testCodes;

    if (!Array.isArray(testCodes) || testCodes.length === 0) {
      throw new Error(`${at}: testCodes must list at least one test code.`);
    }

    const status = entry.status === undefined ? undefined : stringOf(entry.status, `${at}: status`);
    if (status !== undefined && status !== "ACTIVE" && status !== "INACTIVE") {
      throw new Error(`${at}: status must be ACTIVE or INACTIVE.`);
    }

    return {
      name,
      code,
      testCodes: testCodes.map((value: unknown, position) =>
        stringOf(value, `${at}: testCodes[${String(position)}]`).toUpperCase(),
      ),
      ...(entry.description === undefined
        ? {}
        : { description: stringOf(entry.description, `${at}: description`) }),
      ...(entry.price === undefined ? {} : { price: stringOf(entry.price, `${at}: price`) }),
      ...(status === undefined ? {} : { status }),
    };
  });
}

const PACKAGE_KEYS = new Set(["name", "code", "description", "price", "status", "testCodes"]);

function stringOf(value: unknown, at: string): string {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  throw new Error(`${at} must be text.`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
