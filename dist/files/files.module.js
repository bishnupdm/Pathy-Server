var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module } from "@nestjs/common";
import { FilesService } from "./files.service.js";
import { ReportIdentityController } from "./report-identity.controller.js";
import { ReportIdentityService } from "./report-identity.service.js";
import { LocalDiskStorage } from "./storage/local-disk.storage.js";
import { STORAGE_PROVIDER } from "./storage/storage-provider.js";
let FilesModule = class FilesModule {
};
FilesModule = __decorate([
    Module({
        controllers: [ReportIdentityController],
        providers: [
            FilesService,
            ReportIdentityService,
            LocalDiskStorage,
            { provide: STORAGE_PROVIDER, useExisting: LocalDiskStorage },
        ],
        exports: [FilesService, ReportIdentityService],
    })
], FilesModule);
export { FilesModule };
//# sourceMappingURL=files.module.js.map