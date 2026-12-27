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

import { isIP } from "node:net";

export type NodeEnvironment = "development" | "test" | "production";

/**
 * Storage backends this build knows how to talk to.
 *
 * A named set rather than a free string, so that a typo in a deployment's
 * environment fails at boot with a list of what is valid, instead of at the
 * moment somebody uploads a letterhead.
 */
export type StorageProviderName = "DATABASE" | "LOCAL_DISK";

const STORAGE_PROVIDERS: readonly StorageProviderName[] = ["DATABASE", "LOCAL_DISK"];

/** Nest log levels, ordered most severe first. */
export type LogLevel = "error" | "warn" | "log" | "debug" | "verbose";

/**
 * One PostgreSQL connection, in the shape the driver takes it.
 *
 * Named because there are two of them. A managed provider puts a connection
 * pooler in front of Postgres, and the pooler cannot carry everything
 * Postgres can — so the connection the application queries through and the
 * connection a migration runs over are not always the same host.
 */
export interface DatabaseConnection {
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly password: string;
  readonly name: string;
  readonly ssl: boolean;
  readonly sslRejectUnauthorized: boolean;
}

export interface SsoEnvironment {
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly callbackUrl: string;
}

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
  /** Selling the system: signup and the admin site (docs/SAAS_PLAN.md). */
  readonly platform: {
    /** Where the admin site is served. Empty turns every platform route off. */
    readonly adminOrigins: readonly string[];
    /** Addresses and ranges the admin site may be used from. Empty is anywhere. */
    readonly operatorAddresses: readonly string[];
    /** Set, operators sign in with the company's own accounts and nowhere else. */
    readonly sso: SsoEnvironment | null;
    /** Collecting payment. An empty key id means it is not set up. */
    readonly razorpay: {
      readonly apiBaseUrl: string;
      readonly keyId: string;
      readonly keySecret: string;
      readonly webhookSecret: string;
    };
    /** Whether this process sends reminders and closes laboratories. */
    readonly workerEnabled: boolean;
    /** What a scheduler outside this server says to run the same work. */
    readonly cronSecret: string;
    /** Whether anybody may ask for a laboratory. Also needs SMTP. */
    readonly signupEnabled: boolean;
    /** Whether a laboratory that signed up waits for an operator. */
    readonly signupNeedsApproval: boolean;
    readonly trialDays: number;
  };
  /** Who is told when the server breaks, and how sign-in is protected. */
  readonly safety: {
    /** Empty means no alerts. */
    readonly alertEmail: string;
    /** Where the web app is served, for the link in a password email. */
    readonly webBaseUrl: string;
    /**
     * How many proxies stand in front of this server.
     *
     * Zero trusts no forwarded address, and then sign-in attempts are not
     * counted by address either: behind an undeclared proxy every caller
     * shares one, and limiting it would lock out everybody at once.
     */
    readonly trustProxyHops: number;
    /** How many requests one person may make in a minute. Zero is no limit. */
    readonly requestsPerMinute: number;
  };
  /**
   * What this deployment is entitled to run.
   *
   * Separate from permissions on purpose. A permission is about the caller
   * — the same request from an administrator succeeds — and is resolved per
   * request against the tenancy. A feature is about the *installation*: no
   * role grants it, and every caller is refused identically. Merging the
   * two would make a paywall look like a misconfigured role.
   *
   * Every flag defaults to **on**, because the phase gates in
   * docs/PHASES.md assert against a deployment that has everything and must
   * keep passing. A deployment that cannot host a feature switches it off;
   * nothing is switched off by omission.
   */
  readonly features: {
    /**
     * Report rendering, release, delivery and report identity.
     *
     * One flag rather than three: a release needs a stored PDF
     * (`report_versions.file_id` is NOT NULL), a delivery needs a released
     * version to attach, and a letterhead is only ever seen on a rendered
     * report. Gating them separately would allow states where a letterhead
     * can be uploaded but never printed.
     *
     * Off where there is no persistent filesystem and no room for a
     * Chromium — a serverless host, typically.
     */
    readonly reports: boolean;
  };
  /**
   * How this laboratory actually works, where the code cannot assume.
   *
   * Not a feature flag: `features` says what a deployment *can* do, and
   * this says what its operating procedure *requires*. The difference
   * matters for `FEATURE_NOT_ENABLED`, which is a 403 about the plan and
   * would be the wrong answer to "this laboratory does not do that step".
   */
  readonly workflow: {
    /**
     * Whether a specimen must be received before results may be entered or
     * verified — `ResultLifecycleService.blockedReason` and
     * `assertVerifiable`.
     *
     * **Off by default, by explicit instruction** (2026-12-21). It was
     * unconditional, and `docs/UI_IMPLEMENTATION_PLAN.md` §V records both
     * what it protects and what it costs a laboratory that does not track
     * collection.
     *
     * What it protects, when on: a result cannot be stated, signed or
     * released for a patient from whom nothing was ever drawn. That is not
     * hypothetical — it is the defect §R.2 found in this codebase, where an
     * unconfigured test planned no tube, nothing was drawn, and a value was
     * entered and submitted against it anyway.
     *
     * What it costs, when on: every test needs a sample type configured and
     * every tube needs collecting and receiving before the bench can type a
     * number. A laboratory that draws at the counter and runs immediately
     * has to perform two clicks that record nothing it did not already
     * know.
     *
     * Turning it on is a setting, not a code change, and the guards stay
     * fully tested either way (`test/results.spec.ts`,
     * `test/verification.spec.ts`).
     */
    readonly requireSpecimenForResults: boolean;
    /**
     * Whether a reported result has to be signed off by a second person
     * before it reaches a report — the `SUBMITTED → VERIFIED` edge in
     * `ResultLifecycleService`.
     *
     * **Off by default, by explicit instruction** (2026-12-21), on the same
     * footing and for the same reason as the field above:
     * `docs/UI_IMPLEMENTATION_PLAN.md` §W records what each position costs.
     *
     * What it protects, when on: the laboratory's check on itself. A
     * finding reaches a patient only once a second pair of eyes has read
     * it, `verify` refuses the person who entered it, and the name on the
     * report section is the name of whoever signed. `docs/PRD.md` §2.1
     * goal 5 asks for exactly this, and §15 makes the server its authority.
     *
     * What it costs, when on: a single-handed laboratory cannot finish its
     * own work. One technician on duty enters a value, submits it, and the
     * result sits at `SUBMITTED` with nobody permitted to sign it — the
     * order never completes, no report can be generated, and the bench's
     * only way forward is to hold `result:verify` under a second login.
     *
     * When off, submitting *is* the statement: the same transaction writes
     * `VERIFIED`, `verified_by` and `verified_at` against the submitter and
     * closes the work. Nothing is skipped silently — the signature is
     * recorded, it just names one person instead of two.
     *
     * Three things it deliberately does **not** relax, because none of them
     * is about a second reader:
     *
     * - critical values still block **release** until a clinician is
     *   recorded as told (`docs/DATABASE.md` §26.1);
     * - a verified value is still superseded by an amendment carrying a
     *   reason, never edited in place;
     * - `assertVerifiable` still refuses a finding with no specimen behind
     *   it, when `requireSpecimenForResults` is on.
     *
     * Turning it on is a setting, not a code change, and the whole
     * two-person lifecycle stays fully tested either way
     * (`test/verification.spec.ts`, `test/report-lifecycle.spec.ts`).
     */
    readonly requireResultVerification: boolean;
  };
  /**
   * Where uploaded logos, letterheads and signatures go
   * (docs/PHASES.md Phase 12.1). One already stored is read from wherever its
   * own row says, so changing this moves nothing and loses nothing.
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
    /** On Vercel, which has no browser: one small enough to bring along. */
    readonly bringsChromium: boolean;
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
  readonly database: DatabaseConnection & {
    readonly logging: boolean;
    /**
     * Largest number of PostgreSQL connections **this process** opens.
     *
     * The driver's own default is per-process, which is the wrong unit on a
     * host that runs many short-lived copies of the application: ten
     * connections each across fifty concurrent serverless invocations is
     * five hundred, and a pooler will start refusing long before that. A
     * long-running container wants the opposite — enough connections to
     * serve its own concurrency without reopening them.
     *
     * Defaults to the driver's 10, so an existing deployment is unchanged.
     * A serverless host sets it to 1 or 2.
     */
    readonly poolMax: number;
    /**
     * The same database, reached without the connection pooler.
     *
     * A pooler runs in transaction mode, which cannot carry session state,
     * so the work that depends on it has to bypass one: migrations, dumps,
     * logical replication, `LISTEN`/`NOTIFY`. Equal to the fields above when
     * there is no pooler in front.
     */
    readonly direct: DatabaseConnection;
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

function readOrigins(source: NodeJS.ProcessEnv, key: string, issues: string[]): string[] {
  const raw = source[key]?.trim();
  if (!raw) return [];

  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => {
      try {
        return new URL(origin).origin;
      } catch {
        issues.push(`${key} contains an invalid origin "${origin}"`);
        return origin;
      }
    });
}

function readStorageProvider(source: NodeJS.ProcessEnv, issues: string[]): StorageProviderName {
  const raw = source.FILE_STORAGE_PROVIDER?.trim().toUpperCase();
  if (!raw) return "DATABASE";

  if (!STORAGE_PROVIDERS.includes(raw as StorageProviderName)) {
    issues.push(
      `FILE_STORAGE_PROVIDER must be one of ${STORAGE_PROVIDERS.join(", ")}, received "${raw}"`,
    );
    return "DATABASE";
  }
  return raw as StorageProviderName;
}

/**
 * The pooled endpoint's hostname suffix.
 *
 * Neon serves one database on two hostnames that differ only by this suffix
 * on the first label, so the direct endpoint is derivable from the pooled
 * one. `DATABASE_URL_UNPOOLED` overrides the derivation for a provider that
 * does not follow the convention.
 */
const POOLER_SUFFIX = "-pooler";

/**
 * libpq's `sslmode`, mapped onto what node-postgres can actually do.
 *
 * Two deliberate divergences from libpq. It has no opportunistic mode — it
 * either negotiates TLS or it does not — so `allow` and `prefer` encrypt
 * here rather than falling back to plaintext. And `require` in libpq
 * encrypts *without* checking the certificate; this build checks it anyway,
 * because `DATABASE_SSL_REJECT_UNAUTHORIZED` is meant to be the only way to
 * opt out of verification and it has to mean the same thing whether the
 * connection came from a URL or from the discrete variables.
 */
function readSslMode(
  url: URL,
  key: string,
  issues: string[],
  fallbackSsl: boolean,
  rejectUnauthorized: boolean,
): { ssl: boolean; sslRejectUnauthorized: boolean } {
  const mode = url.searchParams.get("sslmode")?.trim().toLowerCase();
  // No `sslmode` in the URL leaves the decision to DATABASE_SSL, which is
  // the same default the discrete variables get. A managed provider always
  // states one.
  if (!mode) return { ssl: fallbackSsl, sslRejectUnauthorized: rejectUnauthorized };

  switch (mode) {
    case "disable":
      return { ssl: false, sslRejectUnauthorized: rejectUnauthorized };
    // The one value that asks for encryption without verification. It is
    // explicit, so it wins over DATABASE_SSL_REJECT_UNAUTHORIZED.
    case "no-verify":
      return { ssl: true, sslRejectUnauthorized: false };
    case "allow":
    case "prefer":
    case "require":
    case "verify-ca":
    case "verify-full":
      return { ssl: true, sslRejectUnauthorized: rejectUnauthorized };
    default:
      issues.push(`${key} has an unrecognised sslmode "${mode}"`);
      return { ssl: true, sslRejectUnauthorized: rejectUnauthorized };
  }
}

/**
 * Parses a `postgres://` connection string into the fields the driver takes.
 *
 * `DATABASE_URL` is how a managed provider hands over a database. It is
 * parsed here rather than passed to `pg` as a URL for two reasons: the SSL
 * decision stays in one place and keeps obeying
 * `DATABASE_SSL_REJECT_UNAUTHORIZED`, and everything downstream — the
 * application's connection and the migration CLI's — goes on reading one
 * validated shape rather than branching on how the environment spelled it.
 *
 * Note that `channel_binding`, which Neon's URL carries, is a libpq
 * parameter that node-postgres does not implement. It is accepted and
 * ignored; the connection is still verified TLS.
 */
function parseConnectionUrl(
  raw: string,
  key: string,
  issues: string[],
  fallbackSsl: boolean,
  rejectUnauthorized: boolean,
): DatabaseConnection | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    issues.push(`${key} is not a valid URL`);
    return null;
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    issues.push(
      `${key} must use the postgres:// or postgresql:// scheme, received "${url.protocol}//"`,
    );
    return null;
  }

  // Percent-decoded: a password containing `@`, `/` or `:` has to be encoded
  // in the URL, and must not reach the driver still encoded.
  const username = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const name = decodeURIComponent(url.pathname.replace(/^\//, ""));

  if (!username) issues.push(`${key} must carry a username`);
  if (!password) issues.push(`${key} must carry a password`);
  if (!name) issues.push(`${key} must name a database`);

  const port = url.port === "" ? 5432 : Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    issues.push(`${key} must have a port between 1 and 65535, received "${url.port}"`);
  }

  return {
    host: url.hostname,
    port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 5432,
    username,
    password,
    name,
    ...readSslMode(url, key, issues, fallbackSsl, rejectUnauthorized),
  };
}

/** The same connection with the pooler endpoint's suffix removed. */
function withoutPooler(connection: DatabaseConnection): DatabaseConnection {
  const labels = connection.host.split(".");
  const endpoint = labels[0];
  if (endpoint === undefined || !endpoint.endsWith(POOLER_SUFFIX)) return connection;

  labels[0] = endpoint.slice(0, -POOLER_SUFFIX.length);
  return { ...connection, host: labels.join(".") };
}

/**
 * The database connections.
 *
 * A connection string is the only way to name a database — there are no
 * discrete host/user/password variables. One URL, parsed once, is what a
 * managed provider hands over, and it leaves nothing to assemble wrongly.
 *
 * **Which variable is read depends on `NODE_ENV`, and that is the point.**
 * The suite drops and rebuilds its schema (`test/global-setup.ts`) and
 * truncates every table between cases (`test/fixtures.ts`), so it reads
 * `TEST_DATABASE_URL` and nothing else. `DATABASE_URL` is never even
 * consulted under test. Pointing the suite at the application's database
 * therefore takes deliberately pasting that URL into the test variable; it
 * cannot happen by leaving an environment file in place.
 */
function readDatabase(
  source: NodeJS.ProcessEnv,
  issues: string[],
  nodeEnv: NodeEnvironment,
): AppEnvironment["database"] {
  const logging = readBoolean(source, "DATABASE_LOGGING", issues, nodeEnv === "development");
  // The driver's own default, so nothing changes for a deployment that does
  // not set it. Capped well below any managed provider's connection limit:
  // a number above that fails at the pooler, where the message names
  // neither this setting nor the process that exhausted it.
  const poolMax = readPositiveInt(source, "DATABASE_POOL_MAX", issues, 10, 100);
  // A URL that states no `sslmode` is assumed to be remote, because every
  // database this reaches now is. Set DATABASE_SSL=false for a plaintext
  // server on the loopback — a failed TLS handshake is a loud, one-line fix,
  // whereas defaulting the other way would quietly send credentials to a
  // managed provider in clear text.
  const ssl = readBoolean(source, "DATABASE_SSL", issues, true);
  // Verifying the server certificate is the whole point of enabling SSL.
  // Turning verification off is an explicit, auditable opt-in for providers
  // that present a self-signed certificate.
  const sslRejectUnauthorized = readBoolean(
    source,
    "DATABASE_SSL_REJECT_UNAUTHORIZED",
    issues,
    true,
  );

  // Only reachable when something below recorded an issue, and
  // `validateEnvironment` throws on any issue — so these values never reach
  // a driver.
  const unusable: DatabaseConnection = {
    host: "",
    port: 5432,
    username: "",
    password: "",
    name: "",
    ssl,
    sslRejectUnauthorized,
  };

  const key = nodeEnv === "test" ? "TEST_DATABASE_URL" : "DATABASE_URL";
  const url = source[key]?.trim() ?? "";
  if (!url) {
    issues.push(`${key} is required`);
    return { ...unusable, logging, poolMax, direct: unusable };
  }

  const pooled = parseConnectionUrl(url, key, issues, ssl, sslRejectUnauthorized);

  // The direct endpoint is derived from the pooled one unless named. Both
  // variables take the `_UNPOOLED` suffix, so the test and application paths
  // are configured identically.
  const unpooledKey = `${key}_UNPOOLED`;
  const unpooled = source[unpooledKey]?.trim() ?? "";
  const direct = unpooled
    ? parseConnectionUrl(unpooled, unpooledKey, issues, ssl, sslRejectUnauthorized)
    : pooled && withoutPooler(pooled);

  return { ...(pooled ?? unusable), logging, poolMax, direct: direct ?? unusable };
}

function readHops(source: NodeJS.ProcessEnv, issues: string[]): number {
  const raw = source.TRUST_PROXY_HOPS?.trim();
  if (!raw) return 0;
  if (/^[0-9]$/.test(raw)) return Number(raw);
  issues.push(`TRUST_PROXY_HOPS must be a number from 0 to 9, received "${raw}"`);
  return 0;
}

function readAddresses(source: NodeJS.ProcessEnv, key: string, issues: string[]): string[] {
  const entries = (source[key] ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const entry of entries) {
    const [address = "", bits, extra] = entry.split("/");
    const most = isIP(address) === 6 ? 128 : 32;
    const range = bits === undefined || (/^\d{1,3}$/.test(bits) && Number(bits) <= most);
    if (isIP(address) === 0 || !range || extra !== undefined) {
      issues.push(`${key} contains "${entry}", which is not an address or a range`);
    }
  }
  return entries;
}

function readSso(source: NodeJS.ProcessEnv, issues: string[]): SsoEnvironment | null {
  const issuer = source.OPERATOR_SSO_ISSUER?.trim() ?? "";
  const clientId = source.OPERATOR_SSO_CLIENT_ID?.trim() ?? "";
  const clientSecret = source.OPERATOR_SSO_CLIENT_SECRET?.trim() ?? "";
  if (!issuer && !clientId && !clientSecret) return null;

  const api = (source.PUBLIC_BASE_URL?.trim() ?? "").replace(/\/+$/, "");
  if (!issuer || !clientId || !clientSecret || !api) {
    issues.push(
      "OPERATOR_SSO_ISSUER, OPERATOR_SSO_CLIENT_ID, OPERATOR_SSO_CLIENT_SECRET and " +
        "PUBLIC_BASE_URL go together: set all four, or none of the first three",
    );
  } else if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(issuer)) {
    issues.push("OPERATOR_SSO_ISSUER must start with https://");
  }
  // Kept as it was typed: it has to equal the provider's own spelling of it.
  return {
    issuer,
    clientId,
    clientSecret,
    callbackUrl: `${api}/api/v1/platform/session/sso/callback`,
  };
}

function readRazorpay(source: NodeJS.ProcessEnv, issues: string[]) {
  const keyId = source.RAZORPAY_KEY_ID?.trim() ?? "";
  const keySecret = source.RAZORPAY_KEY_SECRET?.trim() ?? "";
  const webhookSecret = source.RAZORPAY_WEBHOOK_SECRET?.trim() ?? "";
  // Half set up would take money and never hear that it had.
  if ([keyId, keySecret, webhookSecret].filter(Boolean).length % 3 !== 0) {
    issues.push(
      "RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET go together: " +
        "set all three or none",
    );
  }
  const apiBaseUrl = (source.RAZORPAY_API_BASE_URL?.trim() ?? "https://api.razorpay.com").replace(
    /\/+$/,
    "",
  );
  return { apiBaseUrl, keyId, keySecret, webhookSecret };
}

export function validateEnvironment(source: NodeJS.ProcessEnv = process.env): AppEnvironment {
  const issues: string[] = [];

  const nodeEnv = readNodeEnv(source, issues);
  const environment: AppEnvironment = {
    nodeEnv,
    port: readPort(source, "PORT", issues, 4000),
    logLevel: readLogLevel(source, issues, nodeEnv === "production" ? "log" : "debug"),
    corsOrigins: readOrigins(source, "CORS_ORIGINS", issues),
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
    platform: {
      adminOrigins: readOrigins(source, "ADMIN_ORIGINS", issues),
      operatorAddresses: readAddresses(source, "OPERATOR_ADDRESSES", issues),
      sso: readSso(source, issues),
      razorpay: readRazorpay(source, issues),
      // Off under test, like the delivery worker: a suite runs it by hand.
      workerEnabled: readBoolean(source, "PLATFORM_WORKER_ENABLED", issues, nodeEnv !== "test"),
      cronSecret: source.CRON_SECRET?.trim() ?? "",
      signupEnabled: readBoolean(source, "SIGNUP_ENABLED", issues, false),
      signupNeedsApproval: readBoolean(source, "SIGNUP_NEEDS_APPROVAL", issues, true),
      trialDays: readPositiveInt(source, "TRIAL_DAYS", issues, 14, 365),
    },
    safety: {
      alertEmail: source.ALERT_EMAIL?.trim() ?? "",
      webBaseUrl: (
        source.WEB_BASE_URL?.trim() ??
        source.CORS_ORIGINS?.split(",")[0]?.trim() ??
        ""
      ).replace(/\/+$/, ""),
      trustProxyHops: readHops(source, issues),
      // Ten a second. A busy screen asks for a dozen things as it opens; only
      // a script or a runaway loop keeps that up for a minute.
      requestsPerMinute:
        source.REQUESTS_PER_MINUTE?.trim() === "0"
          ? 0
          : readPositiveInt(source, "REQUESTS_PER_MINUTE", issues, 600, 100_000),
    },
    features: {
      // On unless a deployment says otherwise: the Phase 12 report gate
      // (`test/report-lifecycle.spec.ts`) runs against a build that has
      // reports, and a default of off would silently disarm it.
      reports: readBoolean(source, "FEATURE_REPORTS", issues, true),
    },
    workflow: {
      // Off unless a deployment says otherwise — the reverse of `features`,
      // and deliberately so. See the field's own note for what each
      // position costs.
      requireSpecimenForResults: readBoolean(source, "REQUIRE_SPECIMEN_FOR_RESULTS", issues, false),
      requireResultVerification: readBoolean(source, "REQUIRE_RESULT_VERIFICATION", issues, false),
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
      // Vercel sets this itself, in every function.
      bringsChromium: Boolean(source.VERCEL) && !source.PDF_CHROMIUM_PATH?.trim(),
      // Generous: a twenty-page report with an embedded letterhead is still
      // seconds, and a timeout that fires on a slow machine turns a report
      // into an error the laboratory cannot explain.
      renderTimeoutMs: readPositiveInt(source, "PDF_RENDER_TIMEOUT_MS", issues, 30_000, 300_000),
    },
    database: readDatabase(source, issues, nodeEnv),
  };

  if (issues.length > 0) {
    throw new EnvironmentValidationError(issues);
  }

  return environment;
}
