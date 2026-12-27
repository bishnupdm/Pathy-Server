import { isIP } from "node:net";
const STORAGE_PROVIDERS = ["DATABASE", "LOCAL_DISK"];
const NODE_ENVIRONMENTS = ["development", "test", "production"];
const LOG_LEVELS = ["error", "warn", "log", "debug", "verbose"];
class EnvironmentValidationError extends Error {
    constructor(issues) {
        super(`Invalid environment configuration:\n${issues.map((issue) => `  - ${issue}`).join("\n")}\n` +
            `See labman-server/.env.example.`);
        this.name = "EnvironmentValidationError";
    }
}
function readString(source, key, issues, fallback) {
    const raw = source[key]?.trim();
    if (raw)
        return raw;
    if (fallback !== undefined)
        return fallback;
    issues.push(`${key} is required`);
    return "";
}
function readPort(source, key, issues, fallback) {
    const raw = source[key]?.trim();
    if (!raw)
        return fallback;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        issues.push(`${key} must be an integer between 1 and 65535, received "${raw}"`);
        return fallback;
    }
    return parsed;
}
function readBoolean(source, key, issues, fallback) {
    const raw = source[key]?.trim().toLowerCase();
    if (!raw)
        return fallback;
    if (raw === "true")
        return true;
    if (raw === "false")
        return false;
    issues.push(`${key} must be "true" or "false", received "${raw}"`);
    return fallback;
}
function readLogLevel(source, issues, fallback) {
    const raw = source.LOG_LEVEL?.trim().toLowerCase();
    if (!raw)
        return fallback;
    if (!LOG_LEVELS.includes(raw)) {
        issues.push(`LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}, received "${raw}"`);
        return fallback;
    }
    return raw;
}
function readJwtSecret(source, issues) {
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
function readPositiveInt(source, key, issues, fallback, max) {
    const raw = source[key]?.trim();
    if (!raw)
        return fallback;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
        issues.push(`${key} must be an integer between 1 and ${String(max)}, received "${raw}"`);
        return fallback;
    }
    return parsed;
}
function readNodeEnv(source, issues) {
    const raw = source.NODE_ENV?.trim() ?? "development";
    if (!NODE_ENVIRONMENTS.includes(raw)) {
        issues.push(`NODE_ENV must be one of ${NODE_ENVIRONMENTS.join(", ")}, received "${raw}"`);
        return "development";
    }
    return raw;
}
function readOrigins(source, key, issues) {
    const raw = source[key]?.trim();
    if (!raw)
        return [];
    return raw
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
        .map((origin) => {
        try {
            return new URL(origin).origin;
        }
        catch {
            issues.push(`${key} contains an invalid origin "${origin}"`);
            return origin;
        }
    });
}
function readStorageProvider(source, issues) {
    const raw = source.FILE_STORAGE_PROVIDER?.trim().toUpperCase();
    if (!raw)
        return "DATABASE";
    if (!STORAGE_PROVIDERS.includes(raw)) {
        issues.push(`FILE_STORAGE_PROVIDER must be one of ${STORAGE_PROVIDERS.join(", ")}, received "${raw}"`);
        return "DATABASE";
    }
    return raw;
}
const POOLER_SUFFIX = "-pooler";
function readSslMode(url, key, issues, fallbackSsl, rejectUnauthorized) {
    const mode = url.searchParams.get("sslmode")?.trim().toLowerCase();
    if (!mode)
        return { ssl: fallbackSsl, sslRejectUnauthorized: rejectUnauthorized };
    switch (mode) {
        case "disable":
            return { ssl: false, sslRejectUnauthorized: rejectUnauthorized };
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
function parseConnectionUrl(raw, key, issues, fallbackSsl, rejectUnauthorized) {
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        issues.push(`${key} is not a valid URL`);
        return null;
    }
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
        issues.push(`${key} must use the postgres:// or postgresql:// scheme, received "${url.protocol}//"`);
        return null;
    }
    const username = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const name = decodeURIComponent(url.pathname.replace(/^\//, ""));
    if (!username)
        issues.push(`${key} must carry a username`);
    if (!password)
        issues.push(`${key} must carry a password`);
    if (!name)
        issues.push(`${key} must name a database`);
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
function withoutPooler(connection) {
    const labels = connection.host.split(".");
    const endpoint = labels[0];
    if (endpoint === undefined || !endpoint.endsWith(POOLER_SUFFIX))
        return connection;
    labels[0] = endpoint.slice(0, -POOLER_SUFFIX.length);
    return { ...connection, host: labels.join(".") };
}
function readDatabase(source, issues, nodeEnv) {
    const logging = readBoolean(source, "DATABASE_LOGGING", issues, nodeEnv === "development");
    const poolMax = readPositiveInt(source, "DATABASE_POOL_MAX", issues, 10, 100);
    const ssl = readBoolean(source, "DATABASE_SSL", issues, true);
    const sslRejectUnauthorized = readBoolean(source, "DATABASE_SSL_REJECT_UNAUTHORIZED", issues, true);
    const unusable = {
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
    const unpooledKey = `${key}_UNPOOLED`;
    const unpooled = source[unpooledKey]?.trim() ?? "";
    const direct = unpooled
        ? parseConnectionUrl(unpooled, unpooledKey, issues, ssl, sslRejectUnauthorized)
        : pooled && withoutPooler(pooled);
    return { ...(pooled ?? unusable), logging, poolMax, direct: direct ?? unusable };
}
function readHops(source, issues) {
    const raw = source.TRUST_PROXY_HOPS?.trim();
    if (!raw)
        return 0;
    if (/^[0-9]$/.test(raw))
        return Number(raw);
    issues.push(`TRUST_PROXY_HOPS must be a number from 0 to 9, received "${raw}"`);
    return 0;
}
function readAddresses(source, key, issues) {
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
function readSso(source, issues) {
    const issuer = source.OPERATOR_SSO_ISSUER?.trim() ?? "";
    const clientId = source.OPERATOR_SSO_CLIENT_ID?.trim() ?? "";
    const clientSecret = source.OPERATOR_SSO_CLIENT_SECRET?.trim() ?? "";
    if (!issuer && !clientId && !clientSecret)
        return null;
    const api = (source.PUBLIC_BASE_URL?.trim() ?? "").replace(/\/+$/, "");
    if (!issuer || !clientId || !clientSecret || !api) {
        issues.push("OPERATOR_SSO_ISSUER, OPERATOR_SSO_CLIENT_ID, OPERATOR_SSO_CLIENT_SECRET and " +
            "PUBLIC_BASE_URL go together: set all four, or none of the first three");
    }
    else if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(issuer)) {
        issues.push("OPERATOR_SSO_ISSUER must start with https://");
    }
    return {
        issuer,
        clientId,
        clientSecret,
        callbackUrl: `${api}/api/v1/platform/session/sso/callback`,
    };
}
function readRazorpay(source, issues) {
    const keyId = source.RAZORPAY_KEY_ID?.trim() ?? "";
    const keySecret = source.RAZORPAY_KEY_SECRET?.trim() ?? "";
    const webhookSecret = source.RAZORPAY_WEBHOOK_SECRET?.trim() ?? "";
    if ([keyId, keySecret, webhookSecret].filter(Boolean).length % 3 !== 0) {
        issues.push("RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET go together: " +
            "set all three or none");
    }
    const apiBaseUrl = (source.RAZORPAY_API_BASE_URL?.trim() ?? "https://api.razorpay.com").replace(/\/+$/, "");
    return { apiBaseUrl, keyId, keySecret, webhookSecret };
}
export function validateEnvironment(source = process.env) {
    const issues = [];
    const nodeEnv = readNodeEnv(source, issues);
    const environment = {
        nodeEnv,
        port: readPort(source, "PORT", issues, 4000),
        logLevel: readLogLevel(source, issues, nodeEnv === "production" ? "log" : "debug"),
        corsOrigins: readOrigins(source, "CORS_ORIGINS", issues),
        auth: {
            jwtSecret: readJwtSecret(source, issues),
            jwtIssuer: readString(source, "JWT_ISSUER", issues, "labman"),
            accessTokenTtlSeconds: readPositiveInt(source, "JWT_ACCESS_TTL_SECONDS", issues, 900, 3600),
            refreshTokenTtlDays: readPositiveInt(source, "REFRESH_TOKEN_TTL_DAYS", issues, 30, 365),
        },
        delivery: {
            workerEnabled: readBoolean(source, "DELIVERY_WORKER_ENABLED", issues, nodeEnv !== "test"),
            pollIntervalMs: readPositiveInt(source, "DELIVERY_POLL_INTERVAL_MS", issues, 5_000, 600_000),
            maxAttempts: readPositiveInt(source, "DELIVERY_MAX_ATTEMPTS", issues, 5, 50),
            retryBackoffMs: readPositiveInt(source, "DELIVERY_RETRY_BACKOFF_MS", issues, 60_000, 3_600_000),
            linkTtlHours: readPositiveInt(source, "REPORT_LINK_TTL_HOURS", issues, 168, 8_760),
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
                apiBaseUrl: (source.WHATSAPP_API_BASE_URL?.trim() ?? "https://graph.facebook.com/v21.0").replace(/\/+$/, ""),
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
            workerEnabled: readBoolean(source, "PLATFORM_WORKER_ENABLED", issues, nodeEnv !== "test"),
            cronSecret: source.CRON_SECRET?.trim() ?? "",
            signupEnabled: readBoolean(source, "SIGNUP_ENABLED", issues, false),
            signupNeedsApproval: readBoolean(source, "SIGNUP_NEEDS_APPROVAL", issues, true),
            trialDays: readPositiveInt(source, "TRIAL_DAYS", issues, 14, 365),
        },
        safety: {
            alertEmail: source.ALERT_EMAIL?.trim() ?? "",
            webBaseUrl: (source.WEB_BASE_URL?.trim() ??
                source.CORS_ORIGINS?.split(",")[0]?.trim() ??
                "").replace(/\/+$/, ""),
            trustProxyHops: readHops(source, issues),
            requestsPerMinute: source.REQUESTS_PER_MINUTE?.trim() === "0"
                ? 0
                : readPositiveInt(source, "REQUESTS_PER_MINUTE", issues, 600, 100_000),
        },
        features: {
            reports: readBoolean(source, "FEATURE_REPORTS", issues, true),
        },
        workflow: {
            requireSpecimenForResults: readBoolean(source, "REQUIRE_SPECIMEN_FOR_RESULTS", issues, false),
            requireResultVerification: readBoolean(source, "REQUIRE_RESULT_VERIFICATION", issues, false),
        },
        storage: {
            provider: readStorageProvider(source, issues),
            root: readString(source, "FILE_STORAGE_ROOT", issues, "var/storage"),
        },
        reports: {
            chromiumPath: source.PDF_CHROMIUM_PATH?.trim() ?? "",
            bringsChromium: Boolean(source.VERCEL) && !source.PDF_CHROMIUM_PATH?.trim(),
            renderTimeoutMs: readPositiveInt(source, "PDF_RENDER_TIMEOUT_MS", issues, 30_000, 300_000),
        },
        database: readDatabase(source, issues, nodeEnv),
    };
    if (issues.length > 0) {
        throw new EnvironmentValidationError(issues);
    }
    return environment;
}
//# sourceMappingURL=env.validation.js.map