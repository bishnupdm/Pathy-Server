import { config as loadEnvFile } from "dotenv";
import { DataSource } from "typeorm";

import { validateEnvironment } from "../config/env.validation.js";
import { ENTITIES } from "./entities/index.js";

/**
 * Standalone TypeORM DataSource for the migration CLI.
 *
 * The running application builds its connection from Nest's ConfigService
 * (see `database.module.ts`); this file exists so `npm run migration:*` can
 * connect without booting the Nest application. Both paths read the same
 * validated environment.
 *
 * It uses `database.direct` rather than the application's connection. Where
 * a managed provider puts a pooler in front of Postgres, that pooler runs in
 * transaction mode and cannot carry session state — and a migration that
 * runs over one fails in ways that never name pooling: a `SET` that does not
 * outlive its own transaction, so the next statement reports a relation that
 * does not exist, or a write landing on a backend left read-only by an
 * earlier client. Without a pooler the two connections are identical.
 */
loadEnvFile({ path: [".env.local", ".env"], quiet: true });

const { database } = validateEnvironment();
const connection = database.direct;

export const dataSourceOptions = {
  type: "postgres" as const,
  host: connection.host,
  port: connection.port,
  username: connection.username,
  password: connection.password,
  database: connection.name,
  ssl: connection.ssl ? { rejectUnauthorized: connection.sslRejectUnauthorized } : false,
  // Schema changes go through migrations only — never `synchronize`
  // (docs/DATABASE.md §2, docs/PHASES.md §8).
  synchronize: false,
  migrationsRun: false,
  // Same explicit list the application uses, so the CLI and the running
  // application can never disagree about what the schema contains.
  entities: [...ENTITIES],
  migrations: ["src/database/migrations/*.ts"],
};

export default new DataSource(dataSourceOptions);
