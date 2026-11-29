import "reflect-metadata";
import { Logger, VersioningType } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module.js";
import { REQUEST_ID_HEADER } from "./common/middleware/request-id.middleware.js";
import { APP_CONFIG_KEY } from "./config/configuration.js";
const LOG_LEVEL_ORDER = ["error", "warn", "log", "debug", "verbose"];
async function bootstrap() {
    const app = await NestFactory.create(AppModule, { bufferLogs: true });
    const config = app.get(ConfigService).getOrThrow(APP_CONFIG_KEY);
    app.useLogger(LOG_LEVEL_ORDER.slice(0, LOG_LEVEL_ORDER.indexOf(config.logLevel) + 1));
    app.setGlobalPrefix("api", { exclude: ["health"] });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    app.use(cookieParser());
    app.enableCors({
        origin: config.corsOrigins.length > 0 ? [...config.corsOrigins] : false,
        credentials: true,
        exposedHeaders: [REQUEST_ID_HEADER],
    });
    app.enableShutdownHooks();
    await app.listen(config.port);
    const base = `http://localhost:${config.port}`;
    Logger.log(`API listening on ${base}/api/v1 (${config.nodeEnv}), health at ${base}/health, ` +
        `database ${config.database.name}@${config.database.host}:${config.database.port}`, "Bootstrap");
}
await bootstrap();
//# sourceMappingURL=main.js.map