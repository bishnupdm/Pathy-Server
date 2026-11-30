import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { configureApp } from "./bootstrap.js";
async function bootstrap() {
    const app = await NestFactory.create(AppModule, { bufferLogs: true });
    const config = configureApp(app);
    app.enableShutdownHooks();
    await app.listen(config.port);
    const base = `http://localhost:${config.port}`;
    Logger.log(`API listening on ${base}/api/v1 (${config.nodeEnv}), health at ${base}/health, ` +
        `database ${config.database.name}@${config.database.host}:${config.database.port}`, "Bootstrap");
}
await bootstrap();
//# sourceMappingURL=main.js.map