import { VersioningType } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { NestExpressApplication } from "@nestjs/platform-express";
import compression from "compression";
import cookieParser from "cookie-parser";
import type { NextFunction, Request, Response } from "express";

import { LAB_ID_HEADER } from "./common/http/lab-id.js";
import { REQUEST_ID_HEADER } from "./common/middleware/request-id.middleware.js";
import { APP_CONFIG_KEY } from "./config/configuration.js";
import type { AppEnvironment } from "./config/configuration.js";

/** Log levels enabled at or above the configured verbosity. */
const LOG_LEVEL_ORDER = ["error", "warn", "log", "debug", "verbose"] as const;

/**
 * The largest JSON body the API accepts.
 *
 * Express defaults to 100 KB, which is ample for every request that carries
 * a record and far too small for the one that carries a file: a test
 * catalogue submitted to `POST /tests/import` is a whole spreadsheet of
 * text. Stated here rather than left as a framework default so the bound is
 * auditable, and kept finite because an unbounded body is a
 * denial-of-service surface in the same way an unbounded page size is
 * (`docs/API.md` §12).
 *
 * `ImportTestsDto` caps the import's own `content` well inside this, so an
 * oversized catalogue is refused by validation — with a message naming the
 * limit — rather than by the body parser, which answers 413 outside the
 * error envelope.
 */
const JSON_BODY_LIMIT = "2mb";

/**
 * How long a browser may remember that it is allowed to call this API.
 *
 * Without it the browser asks before almost every request, which on a weak
 * connection is the slowest part of it. Two hours is the most Chrome honours.
 * Where the application and the API share one address nothing is asked at all
 * (docs/DEPLOYMENT.md, "One address").
 */
const PERMISSION_SECONDS = 2 * 60 * 60;

/**
 * Nothing here may be kept by a cache on the way, nor on a shared computer's
 * disk: almost every answer is about a patient. A handler that knows better
 * sets its own.
 */
function keepNothing(_request: Request, response: Response, next: NextFunction): void {
  response.setHeader("Cache-Control", "no-store");
  next();
}

/**
 * What a browser may do with an answer. None of them is a page, so none may be
 * shown inside one, and a file is what its type says it is. The screens set
 * their own (`next.config.ts`). The last one means something over HTTPS only.
 */
function protect(_request: Request, response: Response, next: NextFunction): void {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Strict-Transport-Security", "max-age=31536000");
  next();
}

/** Tokens are left out: a secret is never compressed beside anything else. */
const compressed = (request: Request, response: Response): boolean =>
  !/^\/api\/v1\/(auth|platform)\//.test(request.path) && compression.filter(request, response);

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
export function configureApp(app: NestExpressApplication): AppEnvironment {
  const config = app.get(ConfigService).getOrThrow<AppEnvironment>(APP_CONFIG_KEY);

  app.useLogger(LOG_LEVEL_ORDER.slice(0, LOG_LEVEL_ORDER.indexOf(config.logLevel) + 1));

  // Both entry points create the application with `rawBody`: a payment message
  // is signed over its exact bytes (`PaymentWebhookController`).
  app.useBodyParser("json", { limit: JSON_BODY_LIMIT });

  // Business routes are versioned from the first one: /api/v1/...
  // `/health` opts out via VERSION_NEUTRAL and the exclusion below, so
  // probes keep one stable URL across API versions.
  app.setGlobalPrefix("api", { exclude: ["health"] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });

  // Whose address a request came from: only as many forwarded hops as the
  // deployment vouches for, or a caller could name any address it liked.
  if (config.safety.trustProxyHops > 0) app.set("trust proxy", config.safety.trustProxyHops);

  app.disable("x-powered-by");
  app.use(protect);
  app.use(keepNothing);
  app.use(compression({ filter: compressed }));

  // The refresh token travels as an httpOnly cookie, so it must be parsed
  // before any handler reads it.
  app.use(cookieParser());

  const origins = [...config.corsOrigins, ...config.platform.adminOrigins];
  app.enableCors({
    origin: origins.length > 0 ? origins : false,
    credentials: true,
    maxAge: PERMISSION_SECONDS,
    // Without this the browser cannot read the correlation id, which makes
    // a failed request much harder to report. `x-lab-id` is exposed beside
    // it for the same reason: a screenshot of the network tab, or a saved
    // HAR, then says which laboratory the request came from
    // (`common/http/lab-id.ts`).
    exposedHeaders: [REQUEST_ID_HEADER, LAB_ID_HEADER],
  });

  return config;
}
