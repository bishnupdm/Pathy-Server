import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";

import { FilesService } from "./files.service.js";
import { ReportIdentityController } from "./report-identity.controller.js";
import { ReportIdentityService } from "./report-identity.service.js";
import { DatabaseStorage } from "./storage/database.storage.js";
import { LocalDiskStorage } from "./storage/local-disk.storage.js";
import { STORAGE_PROVIDER, STORAGE_PROVIDERS } from "./storage/storage-provider.js";
import type { StorageProvider } from "./storage/storage-provider.js";

/**
 * Stored files, and the identity a branch prints on a report
 * (docs/PHASES.md Phase 12.1).
 *
 * Phase 12.1 is a prerequisite rather than a feature: it builds what a
 * report needs before there is a report. Nothing here generates, numbers,
 * releases or delivers a document.
 *
 * ## The provider is bound once, here
 *
 * `FILE_STORAGE_PROVIDER` picks where a new file goes: the database, or a
 * folder on this server. Object storage would be a third class in the list
 * below. Everything that stores a file goes through `FilesService`, which only
 * ever sees the interface, so nothing else changes.
 *
 * `FilesService` is exported for `ReportsModule`, which embeds a letterhead
 * and a signature into a rendered document.
 */
@Module({
  controllers: [ReportIdentityController],
  providers: [
    FilesService,
    ReportIdentityService,
    DatabaseStorage,
    LocalDiskStorage,
    {
      provide: STORAGE_PROVIDERS,
      useFactory: (...providers: StorageProvider[]) => providers,
      inject: [DatabaseStorage, LocalDiskStorage],
    },
    {
      provide: STORAGE_PROVIDER,
      useFactory: (config: ConfigService, providers: readonly StorageProvider[]) => {
        const { provider } = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).storage;
        return providers.find((each) => each.name === provider);
      },
      inject: [ConfigService, STORAGE_PROVIDERS],
    },
  ],
  exports: [FilesService, ReportIdentityService],
})
export class FilesModule {}
