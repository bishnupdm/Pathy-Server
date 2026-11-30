import { VersioningType } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import cookieParser from "cookie-parser";

import { REQUEST_ID_HEADER } from "./common/middleware/request-id.middleware.js";
import { APP_CONFIG_KEY } from "./config/configuration.js";
import type { AppEnvironment } from "./config/configuration.js";

/** Log levels enabled at or above the configured verbosity. */
const LOG_LEVEL_ORDER = ["error", "warn", "log", "debug", "verbose"] as const;

/**
 * Everything that must be true of the application before it serves a
 * request, for either entry point.
 *
 * There are two: `main.ts` listens on a port, and `vercel.ts` hands the
 * HTTP adapter to a serverless host. They differ *only* in that. This
 * function exists because the alternative — each entry point configuring
 * the application itself — means the global prefix, the versioning scheme,
 * the cookie parser and the CORS policy are written twice, and the day one
 * copy is edited the other serves a subtly different API. A missing
 * `cookieParser` alone would make every refresh fail on one host and work
 * on the other.
 *
 * Returns the validated environment so the caller can read what it needs
 * without resolving `ConfigService` a second time.
 */
export function configureApp(app: INestApplication): AppEnvironment {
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

  return config;
}
