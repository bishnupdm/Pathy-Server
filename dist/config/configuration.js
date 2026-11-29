import { ConfigModule } from "@nestjs/config";
import { validateEnvironment } from "./env.validation.js";
export const APP_CONFIG_KEY = "app";
export const appConfigModule = ConfigModule.forRoot({
    isGlobal: true,
    cache: true,
    envFilePath: [".env.local", ".env"],
    validate: (raw) => ({
        [APP_CONFIG_KEY]: validateEnvironment(raw),
    }),
});
//# sourceMappingURL=configuration.js.map