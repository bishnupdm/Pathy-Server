import { execFileSync } from "node:child_process";

import { config as loadEnvFile } from "dotenv";
import { Client } from "pg";

import { validateEnvironment } from "../src/config/env.validation.js";

/**
 * Brings the test database to the current schema.
 *
 * Tests run against a real PostgreSQL, not an in-memory substitute. Tenant
 * isolation is enforced partly by composite foreign keys and partly by query
 * construction, and neither is exercised by a fake — a test suite that mocked
 * the database would pass while the isolation it claims to verify was absent.
 *
 * The database is the one `TEST_DATABASE_URL` names, which is a dedicated
 * branch of the managed project. `DATABASE_URL` cannot be used here even by
 * accident: under `NODE_ENV=test` the validator reads only the test variable
 * (see `src/config/env.validation.ts`).
 *
 * The schema is dropped and rebuilt by running the real migrations, so the
 * suite also proves the database can be recreated from them
 * (docs/PHASES.md §8). It is the `public` schema that is reset rather than a
 * whole database: a branch is itself the isolation boundary, and every
 * object this project creates lives in `public` — no `schema` is configured
 * anywhere.
 */

// This process is not the application, so nothing has loaded an environment
// file for it, and `NODE_ENV` has to say `test` before the validator will
// hand over `TEST_DATABASE_URL`. Both must happen before `setup` runs.
process.env.NODE_ENV = "test";
loadEnvFile({ path: [".env.local", ".env"], quiet: true });

export async function setup(): Promise<void> {
  // Resetting a schema and running migrations are both session-scoped, so
  // this is the direct endpoint rather than the pooled one.
  const { direct } = validateEnvironment().database;

  const client = new Client({
    host: direct.host,
    port: direct.port,
    user: direct.username,
    password: direct.password,
    database: direct.name,
    ssl: direct.ssl ? { rejectUnauthorized: direct.sslRejectUnauthorized } : false,
  });

  await client.connect();
  try {
    // Dropped and rebuilt each run: a schema left over from an earlier
    // migration set would make failures impossible to interpret. This takes
    // the `migrations` table with it, so every migration runs again.
    await client.query("DROP SCHEMA IF EXISTS public CASCADE");
    await client.query("CREATE SCHEMA public");
  } finally {
    await client.end();
  }

  execFileSync(
    "npx",
    ["typeorm-ts-node-esm", "migration:run", "-d", "src/database/data-source.ts"],
    {
      stdio: "pipe",
      env: { ...process.env, NODE_ENV: "test", DATABASE_LOGGING: "false" },
    },
  );
}
