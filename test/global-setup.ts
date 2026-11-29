import { execFileSync } from "node:child_process";

import { Client } from "pg";

/**
 * Creates the test database and brings it to the current schema.
 *
 * Tests run against a real PostgreSQL, not an in-memory substitute. Tenant
 * isolation is enforced partly by composite foreign keys and partly by query
 * construction, and neither is exercised by a fake — a test suite that mocked
 * the database would pass while the isolation it claims to verify was absent.
 *
 * The schema is built by running the real migrations, so the suite also
 * proves the database can be recreated from them (docs/PHASES.md §8).
 */
const TEST_DATABASE = process.env.TEST_DATABASE_NAME ?? "lms_test";

export async function setup(): Promise<void> {
  const admin = new Client({
    host: process.env.DATABASE_HOST ?? "localhost",
    port: Number(process.env.DATABASE_PORT ?? 5432),
    user: process.env.DATABASE_USER ?? "lms",
    password: process.env.DATABASE_PASSWORD ?? "lms_dev_password",
    database: "postgres",
  });

  await admin.connect();
  try {
    // Dropped and rebuilt each run: a schema left over from an earlier
    // migration set would make failures impossible to interpret.
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${TEST_DATABASE}"`);
  } finally {
    await admin.end();
  }

  execFileSync(
    "npx",
    ["typeorm-ts-node-esm", "migration:run", "-d", "src/database/data-source.ts"],
    {
      stdio: "pipe",
      env: { ...process.env, DATABASE_NAME: TEST_DATABASE, DATABASE_LOGGING: "false" },
    },
  );
}
