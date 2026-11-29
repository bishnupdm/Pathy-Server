import "reflect-metadata";

import { Logger, VersioningType } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";

import { AppModule } from "./app.module.js";
import { REQUEST_ID_HEADER } from "./common/middleware/request-id.middleware.js";
import { APP_CONFIG_KEY } from "./config/configuration.js";
import type { AppEnvironment } from "./config/configuration.js";

/** Log levels enabled at or above the configured verbosity. */
const LOG_LEVEL_ORDER = ["error", "warn", "log", "debug", "verbose"] as const;

async function bootstrap(): Promise<void> {
  // Buffer early logs so configuration failures are reported through the
  // configured logger rather than being written before it exists.
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService).getOrThrow<AppEnvironment>(APP_CONFIG_KEY);

  app.useLogger(LOG_LEVEL_ORDER.slice(0, LOG_LEVEL_ORDER.indexOf(config.logLevel) + 1));

  // Business routes are versioned from the first one: /api/v1/...
  // `/health` opts out via VERSION_NEUTRAL and the exclusion below, so
  // probes keep one stable URL across API versions.
  app.setGlobalPrefix("api", { exclude: ["health"] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });

  // The refresh token travels as an httpOnly cookie, so it must be parsed
  // before any handler reads it.
  app.use(cookieParser());

  app.enableCors({
    origin: config.corsOrigins.length > 0 ? [...config.corsOrigins] : false,
    credentials: true,
    // Without this the browser cannot read the correlation id, which makes
    // a failed request much harder to report.
    exposedHeaders: [REQUEST_ID_HEADER],
  });

  // Close PostgreSQL connections cleanly on SIGTERM/SIGINT.
  app.enableShutdownHooks();

  await app.listen(config.port);

  const base = `http://localhost:${config.port}`;
  Logger.log(
    `API listening on ${base}/api/v1 (${config.nodeEnv}), health at ${base}/health, ` +
      `database ${config.database.name}@${config.database.host}:${config.database.port}`,
    "Bootstrap",
  );
}

await bootstrap();
