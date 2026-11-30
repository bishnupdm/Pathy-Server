import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";

import { APP_CONFIG_KEY } from "../config/configuration.js";
import { ENTITIES } from "./entities/index.js";
import type { AppEnvironment } from "../config/configuration.js";

/**
 * PostgreSQL connection.
 *
 * Entities are registered from one explicit list (`./entities/index.ts`)
 * rather than a filesystem glob, and migrations are applied deliberately —
 * `migrationsRun` is false so a deployment never silently alters the schema
 * on boot (docs/DATABASE.md §45).
 *
 * `synchronize` is permanently false: every schema change must be a
 * reviewed migration (docs/DATABASE.md §2, §45).
 *
 * `poolSize` is this process's share of the database's connection budget.
 * The driver's default is sized for one long-running process; a host that
 * runs many short-lived ones has to be told, because the failure arrives as
 * the pooler refusing a connection rather than as anything naming a pool.
 *
 * This is the application's query traffic, so it uses the pooled connection
 * when the environment supplies one — `database.direct` is for the migration
 * CLI (see `data-source.ts`). Nothing here depends on session state: there
 * is no `schema` to `SET search_path` for, and the delivery queue polls
 * `FOR UPDATE SKIP LOCKED` inside a transaction rather than using
 * `LISTEN`/`NOTIFY`, so a pooler in transaction mode carries all of it.
 */
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const { database } = configService.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);

        return {
          type: "postgres" as const,
          host: database.host,
          port: database.port,
          username: database.username,
          password: database.password,
          database: database.name,
          ssl: database.ssl ? { rejectUnauthorized: database.sslRejectUnauthorized } : false,
          synchronize: false,
          migrationsRun: false,
          logging: database.logging,
          // Per process, not per deployment. A serverless host runs many
          // copies of this application at once, each opening its own pool,
          // so the driver's default of ten multiplies into a pooler refusing
          // connections under load — see `DATABASE_POOL_MAX`.
          poolSize: database.poolMax,
          entities: [...ENTITIES],
          migrations: [`${import.meta.dirname}/migrations/*{.ts,.js}`],
        };
      },
    }),
  ],
})
export class DatabaseModule {}
