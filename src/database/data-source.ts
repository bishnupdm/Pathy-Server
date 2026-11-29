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
 */
loadEnvFile({ path: [".env.local", ".env"], quiet: true });

const { database } = validateEnvironment();

export const dataSourceOptions = {
  type: "postgres" as const,
  host: database.host,
  port: database.port,
  username: database.username,
  password: database.password,
  database: database.name,
  ssl: database.ssl ? { rejectUnauthorized: database.sslRejectUnauthorized } : false,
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
