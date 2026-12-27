import { VersioningType } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import compression from "compression";
import cookieParser from "cookie-parser";
import { LAB_ID_HEADER } from "./common/http/lab-id.js";
import { REQUEST_ID_HEADER } from "./common/middleware/request-id.middleware.js";
import { APP_CONFIG_KEY } from "./config/configuration.js";
const LOG_LEVEL_ORDER = ["error", "warn", "log", "debug", "verbose"];
const JSON_BODY_LIMIT = "2mb";
const PERMISSION_SECONDS = 2 * 60 * 60;
function keepNothing(_request, response, next) {
    response.setHeader("Cache-Control", "no-store");
    next();
}
function protect(_request, response, next) {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Strict-Transport-Security", "max-age=31536000");
    next();
}
const compressed = (request, response) => !/^\/api\/v1\/(auth|platform)\//.test(request.path) && compression.filter(request, response);
export function configureApp(app) {
    const config = app.get(ConfigService).getOrThrow(APP_CONFIG_KEY);
    app.useLogger(LOG_LEVEL_ORDER.slice(0, LOG_LEVEL_ORDER.indexOf(config.logLevel) + 1));
    app.useBodyParser("json", { limit: JSON_BODY_LIMIT });
    app.setGlobalPrefix("api", { exclude: ["health"] });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    if (config.safety.trustProxyHops > 0)
        app.set("trust proxy", config.safety.trustProxyHops);
    app.disable("x-powered-by");
    app.use(protect);
    app.use(keepNothing);
    app.use(compression({ filter: compressed }));
    app.use(cookieParser());
    const origins = [...config.corsOrigins, ...config.platform.adminOrigins];
    app.enableCors({
        origin: origins.length > 0 ? origins : false,
        credentials: true,
        maxAge: PERMISSION_SECONDS,
        exposedHeaders: [REQUEST_ID_HEADER, LAB_ID_HEADER],
    });
    return config;
}
//# sourceMappingURL=bootstrap.js.map