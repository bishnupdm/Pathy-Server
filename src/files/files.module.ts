import { Module } from "@nestjs/common";

import { FilesService } from "./files.service.js";
import { ReportIdentityController } from "./report-identity.controller.js";
import { ReportIdentityService } from "./report-identity.service.js";
import { LocalDiskStorage } from "./storage/local-disk.storage.js";
import { STORAGE_PROVIDER } from "./storage/storage-provider.js";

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
 * `STORAGE_PROVIDER` resolves to `LocalDiskStorage` today. Object storage
 * is a second class and a different binding — and because everything that
 * stores a file goes through `FilesService`, and `FilesService` only ever
 * sees the interface, nothing else changes. That is the phase's "local disk
 * first; object storage later without touching a caller", expressed as a
 * single line of wiring.
 *
 * `FilesService` is exported for `ReportsModule`, which embeds a letterhead
 * and a signature into a rendered document, and for Phase 12.2, which
 * stores the PDF it produces.
 */
@Module({
  controllers: [ReportIdentityController],
  providers: [
    FilesService,
    ReportIdentityService,
    LocalDiskStorage,
    { provide: STORAGE_PROVIDER, useExisting: LocalDiskStorage },
  ],
  exports: [FilesService, ReportIdentityService],
})
export class FilesModule {}
