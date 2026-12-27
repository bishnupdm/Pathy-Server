import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DataSource } from "typeorm";
import { AppModule } from "./app.module.js";
import { configureApp } from "./bootstrap.js";
async function bootstrap() {
    const app = await NestFactory.create(AppModule, {
        bufferLogs: true,
        rawBody: true,
    });
    const config = configureApp(app);
    app.enableShutdownHooks();
    await app.listen(config.port);
    const base = `http://localhost:${config.port}`;
    Logger.log(`API listening on ${base}/api/v1 (${config.nodeEnv}), health at ${base}/health, ` +
        `database ${config.database.name}@${config.database.host}:${config.database.port}`, "Bootstrap");
    const dataSource = app.get(DataSource);
    const waiting = await migrationsWaiting(dataSource);
    if (waiting > 0) {
        Logger.error(`The database is ${String(waiting)} ${waiting === 1 ? "migration" : "migrations"} behind ` +
            "this version and requests will fail. Run: npm run migration:run --workspace labman-server", "Bootstrap");
    }
}
async function migrationsWaiting(dataSource) {
    const run = await dataSource
        .query(`SELECT "name" FROM "migrations"`)
        .catch(() => []);
    const names = new Set(run.map((row) => row.name));
    return dataSource.migrations.filter((migration) => !names.has(migration.name ?? "")).length;
}
await bootstrap();
//# sourceMappingURL=main.js.map