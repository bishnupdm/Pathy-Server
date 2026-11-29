import { ConfigModule } from "@nestjs/config";

import { validateEnvironment } from "./env.validation.js";
import type {
  AppEnvironment,
  DatabaseConnection,
  LogLevel,
  NodeEnvironment,
  StorageProviderName,
} from "./env.validation.js";

export const APP_CONFIG_KEY = "app";

/**
 * Typed configuration namespace. `validate` runs once at bootstrap, so an
 * invalid environment fails fast instead of surfacing inside a request.
 */
export const appConfigModule = ConfigModule.forRoot({
  isGlobal: true,
  cache: true,
  envFilePath: [".env.local", ".env"],
  validate: (raw: Record<string, unknown>) => ({
    [APP_CONFIG_KEY]: validateEnvironment(raw as NodeJS.ProcessEnv),
  }),
});

export type { AppEnvironment, DatabaseConnection, LogLevel, NodeEnvironment, StorageProviderName };
