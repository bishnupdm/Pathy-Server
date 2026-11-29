/**
 * Environment validation.
 *
 * The API must refuse to start on an invalid or incomplete environment
 * rather than failing later inside a request (docs/PHASES.md §7).
 *
 * Validation is hand-rolled here to keep Phase 0 free of dependencies that
 * the architecture documents have not specified. Richer request-payload
 * validation is introduced with the backend foundation in Phase 1.
 */

export type NodeEnvironment = "development" | "test" | "production";

/**
 * Storage backends this build knows how to talk to.
 *
 * One value today. It is a named set rather than a free string so that a
 * typo in a deployment's environment fails at boot with a list of what is
 * valid, instead of at the moment somebody uploads a letterhead.
 */
export type StorageProviderName = "LOCAL_DISK";

const STORAGE_PROVIDERS: readonly StorageProviderName[] = ["LOCAL_DISK"];

/** Nest log levels, ordered most severe first. */
export type LogLevel = "error" | "warn" | "log" | "debug" | "verbose";

export interface AppEnvironment {
  readonly nodeEnv: NodeEnvironment;
  readonly port: number;
  readonly logLevel: LogLevel;
  readonly corsOrigins: readonly string[];
  readonly auth: {
    readonly jwtSecret: string;
    readonly jwtIssuer: string;
    readonly accessTokenTtlSeconds: number;
    readonly refreshTokenTtlDays: number;
  };
  /**
   * Where uploaded and generated files live (docs/PHASES.md Phase 12.1).
   *
   * The provider is named in configuration rather than chosen in code, so
   * moving a deployment from local disk to object storage is a setting and
   * a new `StorageProvider`, not a change to anything that stores a file.
   */
  readonly storage: {
    readonly provider: StorageProviderName;
    /** Root directory for `LOCAL_DISK`. Ignored by every other provider. */
    readonly root: string;
  };
  /**
   * Report rendering (docs/PHASES.md Phase 12.1).
   *
   * `chromiumPath` is empty by default, which means "use the browser
   * Puppeteer downloaded". A container image that installs Chromium through
   * its package manager sets it instead, and so does a machine with no room
   * for a second copy.
   */
  readonly reports: {
    readonly chromiumPath: string;
    readonly renderTimeoutMs: number;
  };
  /**
   * Report delivery (docs/PHASES.md Phase 12.3).
   *
   * The worker, the two outbound channels and the link the patient follows.
   * Both channels are **off unless configured**: a half-configured SMTP
   * server that silently drops mail is worse than a channel that says it is
   * unavailable, so an unconfigured channel refuses at the point somebody
   * asks for it rather than failing later in a queue.
   */
  readonly delivery: {
    /**
     * Whether this process runs the queue worker.
     *
     * Off in tests, so a background poller cannot race an assertion, and a
     * switch a deployment can use to keep the API and the worker separate
     * processes later.
     */
    readonly workerEnabled: boolean;
    readonly pollIntervalMs: number;
    /** Attempts before a delivery is left `FAILED` for somebody to look at. */
    readonly maxAttempts: number;
    /** First retry delay. Each attempt doubles it (docs/API.md §21). */
    readonly retryBackoffMs: number;
    /** How long a tokenised report link stays openable. */
    readonly linkTtlHours: number;
    /** Accesses one link may serve before it is refused. */
    readonly linkMaxAccesses: number;
    /**
     * Where the patient's link points — the public origin of this API, which
     * is not necessarily the origin the staff application is served from.
     */
    readonly publicBaseUrl: string;
    readonly smtp: {
      readonly host: string;
      readonly port: number;
      readonly secure: boolean;
      readonly username: string;
      readonly password: string;
      /** The `From` header. Required for the channel to be usable. */
      readonly from: string;
    };
    readonly whatsapp: {
      /** Meta's Cloud API base, overridable for a gateway or a sandbox. */
      readonly apiBaseUrl: string;
      readonly phoneNumberId: string;
      readonly accessToken: string;
      /**
       * The approved message template's name and language.
       *
       * WhatsApp refuses free-form business-initiated messages, so a report
       * notification has to be a template the provider has approved.
       */
      readonly templateName: string;
      readonly templateLanguage: string;
    };
  };
  readonly database: {
    readonly host: string;
    readonly port: number;
    readonly username: string;
    readonly password: string;
    readonly name: string;
    readonly ssl: boolean;
    readonly sslRejectUnauthorized: boolean;
    readonly logging: boolean;
  };
}

const NODE_ENVIRONMENTS: readonly NodeEnvironment[] = ["development", "test", "production"];

const LOG_LEVELS: readonly LogLevel[] = ["error", "warn", "log", "debug", "verbose"];

class EnvironmentValidationError extends Error {
  constructor(issues: readonly string[]) {
    super(
      `Invalid environment configuration:\n${issues.map((issue) => `  - ${issue}`).join("\n")}\n` +
        `See labman-server/.env.example.`,
    );
    this.name = "EnvironmentValidationError";
  }
}

function readString(
  source: NodeJS.ProcessEnv,
  key: string,
  issues: string[],
  fallback?: string,
): string {
  const raw = source[key]?.trim();
  if (raw) return raw;
  if (fallback !== undefined) return fallback;
  issues.push(`${key} is required`);
  return "";
}

function readPort(source: NodeJS.ProcessEnv, key: string, issues: string[], fallback: number) {
  const raw = source[key]?.trim();
  if (!raw) return fallback;

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    issues.push(`${key} must be an integer between 1 and 65535, received "${raw}"`);
    return fallback;
  }
  return parsed;
}

function readBoolean(source: NodeJS.ProcessEnv, key: string, issues: string[], fallback: boolean) {
  const raw = source[key]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (raw === "true") return true;
  if (raw === "false") return false;
  issues.push(`${key} must be "true" or "false", received "${raw}"`);
  return fallback;
}

function readLogLevel(source: NodeJS.ProcessEnv, issues: string[], fallback: LogLevel): LogLevel {
  const raw = source.LOG_LEVEL?.trim().toLowerCase();
  if (!raw) return fallback;
  if (!LOG_LEVELS.includes(raw as LogLevel)) {
    issues.push(`LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}, received "${raw}"`);
    return fallback;
  }
  return raw as LogLevel;
}

/**
 * The signing key. Required with no fallback: a default here would ship to
 * production as a publicly known secret, and anyone holding it can mint a
 * valid token for any user.
 */
function readJwtSecret(source: NodeJS.ProcessEnv, issues: string[]): string {
  const raw = source.JWT_SECRET?.trim();
  if (!raw) {
    issues.push("JWT_SECRET is required");
    return "";
  }
  if (raw.length < 32) {
    issues.push(`JWT_SECRET must be at least 32 characters, received ${String(raw.length)}`);
  }
  return raw;
}

function readPositiveInt(
  source: NodeJS.ProcessEnv,
  key: string,
  issues: string[],
  fallback: number,
  max: number,
): number {
  const raw = source[key]?.trim();
  if (!raw) return fallback;

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    issues.push(`${key} must be an integer between 1 and ${String(max)}, received "${raw}"`);
    return fallback;
  }
  return parsed;
}

function readNodeEnv(source: NodeJS.ProcessEnv, issues: string[]): NodeEnvironment {
  const raw = source.NODE_ENV?.trim() ?? "development";
  if (!NODE_ENVIRONMENTS.includes(raw as NodeEnvironment)) {
    issues.push(`NODE_ENV must be one of ${NODE_ENVIRONMENTS.join(", ")}, received "${raw}"`);
    return "development";
  }
  return raw as NodeEnvironment;
}

function readOrigins(source: NodeJS.ProcessEnv, issues: string[]): string[] {
  const raw = source.CORS_ORIGINS?.trim();
  if (!raw) return [];

  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => {
      try {
        return new URL(origin).origin;
      } catch {
        issues.push(`CORS_ORIGINS contains an invalid origin "${origin}"`);
        return origin;
      }
    });
}

function readStorageProvider(source: NodeJS.ProcessEnv, issues: string[]): StorageProviderName {
  const raw = source.FILE_STORAGE_PROVIDER?.trim().toUpperCase();
  if (!raw) return "LOCAL_DISK";

  if (!STORAGE_PROVIDERS.includes(raw as StorageProviderName)) {
    issues.push(
      `FILE_STORAGE_PROVIDER must be one of ${STORAGE_PROVIDERS.join(", ")}, received "${raw}"`,
    );
    return "LOCAL_DISK";
  }
  return raw as StorageProviderName;
}

export function validateEnvironment(source: NodeJS.ProcessEnv = process.env): AppEnvironment {
  const issues: string[] = [];

  const nodeEnv = readNodeEnv(source, issues);
  const environment: AppEnvironment = {
    nodeEnv,
    port: readPort(source, "PORT", issues, 4000),
    logLevel: readLogLevel(source, issues, nodeEnv === "production" ? "log" : "debug"),
    corsOrigins: readOrigins(source, issues),
    auth: {
      jwtSecret: readJwtSecret(source, issues),
      jwtIssuer: readString(source, "JWT_ISSUER", issues, "labman"),
      // Short by design: the access token cannot be revoked, so its lifetime
      // is the window in which a revoked session still works. Capped at one
      // hour for that reason.
      accessTokenTtlSeconds: readPositiveInt(source, "JWT_ACCESS_TTL_SECONDS", issues, 900, 3600),
      refreshTokenTtlDays: readPositiveInt(source, "REFRESH_TOKEN_TTL_DAYS", issues, 30, 365),
    },
    delivery: {
      // Off under test: a poller running alongside a suite would claim the
      // rows the suite is asserting about.
      workerEnabled: readBoolean(source, "DELIVERY_WORKER_ENABLED", issues, nodeEnv !== "test"),
      pollIntervalMs: readPositiveInt(source, "DELIVERY_POLL_INTERVAL_MS", issues, 5_000, 600_000),
      // Five attempts over roughly half an hour of doubling. Past that a
      // human should look at it rather than the queue keep trying.
      maxAttempts: readPositiveInt(source, "DELIVERY_MAX_ATTEMPTS", issues, 5, 50),
      retryBackoffMs: readPositiveInt(
        source,
        "DELIVERY_RETRY_BACKOFF_MS",
        issues,
        60_000,
        3_600_000,
      ),
      // A week: long enough for somebody to get to their messages, short
      // enough that a forwarded link stops working.
      linkTtlHours: readPositiveInt(source, "REPORT_LINK_TTL_HOURS", issues, 168, 8_760),
      // Generous for one patient opening their report on two devices, and
      // low enough that a link posted publicly stops serving quickly.
      linkMaxAccesses: readPositiveInt(source, "REPORT_LINK_MAX_ACCESSES", issues, 20, 1_000),
      publicBaseUrl: (source.PUBLIC_BASE_URL?.trim() ?? "").replace(/\/+$/, ""),
      smtp: {
        host: source.SMTP_HOST?.trim() ?? "",
        port: readPort(source, "SMTP_PORT", issues, 587),
        secure: readBoolean(source, "SMTP_SECURE", issues, false),
        username: source.SMTP_USERNAME?.trim() ?? "",
        password: source.SMTP_PASSWORD ?? "",
        from: source.SMTP_FROM?.trim() ?? "",
      },
      whatsapp: {
        apiBaseUrl: (
          source.WHATSAPP_API_BASE_URL?.trim() ?? "https://graph.facebook.com/v21.0"
        ).replace(/\/+$/, ""),
        phoneNumberId: source.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? "",
        accessToken: source.WHATSAPP_ACCESS_TOKEN?.trim() ?? "",
        templateName: source.WHATSAPP_TEMPLATE_NAME?.trim() ?? "",
        templateLanguage: source.WHATSAPP_TEMPLATE_LANGUAGE?.trim() ?? "en",
      },
    },
    storage: {
      provider: readStorageProvider(source, issues),
      // Relative to the working directory by default, which is right for a
      // development machine and wrong for a container — where this is a
      // mounted volume and is always set explicitly.
      root: readString(source, "FILE_STORAGE_ROOT", issues, "var/storage"),
    },
    reports: {
      chromiumPath: source.PDF_CHROMIUM_PATH?.trim() ?? "",
      // Generous: a twenty-page report with an embedded letterhead is still
      // seconds, and a timeout that fires on a slow machine turns a report
      // into an error the laboratory cannot explain.
      renderTimeoutMs: readPositiveInt(source, "PDF_RENDER_TIMEOUT_MS", issues, 30_000, 300_000),
    },
    database: {
      host: readString(source, "DATABASE_HOST", issues, "localhost"),
      port: readPort(source, "DATABASE_PORT", issues, 5432),
      username: readString(source, "DATABASE_USER", issues),
      password: readString(source, "DATABASE_PASSWORD", issues),
      name: readString(source, "DATABASE_NAME", issues),
      ssl: readBoolean(source, "DATABASE_SSL", issues, false),
      // Verifying the server certificate is the whole point of enabling SSL.
      // Turning verification off is an explicit, auditable opt-in for
      // providers that present a self-signed certificate.
      sslRejectUnauthorized: readBoolean(source, "DATABASE_SSL_REJECT_UNAUTHORIZED", issues, true),
      logging: readBoolean(source, "DATABASE_LOGGING", issues, nodeEnv === "development"),
    },
  };

  if (issues.length > 0) {
    throw new EnvironmentValidationError(issues);
  }

  return environment;
}
