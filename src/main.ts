import "reflect-metadata";

import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";

import { AppModule } from "./app.module.js";
import { configureApp } from "./bootstrap.js";

/**
 * The long-running entry point: a container, a VM, a development machine.
 *
 * Everything about *how the API behaves* lives in `configureApp`, shared
 * with `vercel.ts`. What is here is only what a process that owns a port
 * does and a serverless invocation must not: bind the port, and install
 * signal handlers.
 */
async function bootstrap(): Promise<void> {
  // Buffer early logs so configuration failures are reported through the
  // configured logger rather than being written before it exists.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  const config = configureApp(app);

  // Close PostgreSQL connections cleanly on SIGTERM/SIGINT. Owned by this
  // entry point alone: a serverless invocation does not own the process, so
  // registering signal handlers per request there would leak a listener on
  // every cold start.
  app.enableShutdownHooks();

  await app.listen(config.port);

  const base = `http://localhost:${config.port}`;
  Logger.log(
    `API listening on ${base}/api/v1 (${config.nodeEnv}), health at ${base}/health, ` +
      `database ${config.database.name}@${config.database.host}:${config.database.port}`,
    "Bootstrap",
  );

  // Otherwise the first anybody hears of it is "column … does not exist".
  const dataSource = app.get(DataSource);
  const waiting = await migrationsWaiting(dataSource);
  if (waiting > 0) {
    Logger.error(
      `The database is ${String(waiting)} ${waiting === 1 ? "migration" : "migrations"} behind ` +
        "this version and requests will fail. Run: npm run migration:run --workspace labman-server",
      "Bootstrap",
    );
  }
}

async function migrationsWaiting(dataSource: DataSource): Promise<number> {
  const run = await dataSource
    .query<{ name: string }[]>(`SELECT "name" FROM "migrations"`)
    .catch(() => []);
  const names = new Set(run.map((row) => row.name));
  return dataSource.migrations.filter((migration) => !names.has(migration.name ?? "")).length;
}

await bootstrap();
