var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Res, UploadedFile, UseInterceptors, } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { RequiresFeature } from "../common/features/require-feature.decorator.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { FilesService } from "./files.service.js";
import { ReportIdentityService } from "./report-identity.service.js";
import { CreateSignatoryDto, UpdateReportIdentityDto, UpdateSignatoryDto, } from "./dto/report-identity.dto.js";
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
let ReportIdentityController = class ReportIdentityController {
    identity;
    files;
    constructor(identity, files) {
        this.identity = identity;
        this.files = files;
    }
    find(tenant, id) {
        return this.identity.find(tenant, id);
    }
    update(tenant, id, dto) {
        return this.identity.update(tenant, id, dto);
    }
    setLetterhead(tenant, id, file) {
        return this.identity.setLetterhead(tenant, id, assertUpload(file));
    }
    clearLetterhead(tenant, id) {
        return this.identity.clearLetterhead(tenant, id);
    }
    async letterhead(tenant, id, response) {
        const identity = await this.identity.find(tenant, id);
        if (identity.letterheadFileId === null) {
            throw new BadRequestException({
                code: ApiErrorCode.NOT_FOUND,
                message: "This branch has no letterhead.",
            });
        }
        await sendFile(this.files, tenant, identity.letterheadFileId, response);
    }
    listSignatories(tenant, id) {
        return this.identity.find(tenant, id).then((identity) => identity.signatories);
    }
    addSignatory(tenant, id, dto) {
        return this.identity.addSignatory(tenant, id, dto);
    }
    updateSignatory(tenant, id, signatoryId, dto) {
        return this.identity.updateSignatory(tenant, id, signatoryId, dto);
    }
    retireSignatory(tenant, id, signatoryId) {
        return this.identity.retireSignatory(tenant, id, signatoryId);
    }
    setSignature(tenant, id, signatoryId, file) {
        return this.identity.setSignature(tenant, id, signatoryId, assertUpload(file));
    }
    async signature(tenant, id, signatoryId, response) {
        const signatories = await this.identity.find(tenant, id);
        const signatory = signatories.signatories.find((row) => row.id === signatoryId);
        if (!signatory?.signatureFileId) {
            throw new BadRequestException({
                code: ApiErrorCode.NOT_FOUND,
                message: "That signatory has no signature image.",
            });
        }
        await sendFile(this.files, tenant, signatory.signatureFileId, response);
    }
};
__decorate([
    RequirePermissions("branch:read"),
    Get(":id/report-identity"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReportIdentityController.prototype, "find", null);
__decorate([
    RequirePermissions("branch:manage"),
    RequiresFeature("reports"),
    Put(":id/report-identity"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateReportIdentityDto]),
    __metadata("design:returntype", void 0)
], ReportIdentityController.prototype, "update", null);
__decorate([
    RequirePermissions("branch:manage"),
    RequiresFeature("reports"),
    Post(":id/report-identity/letterhead"),
    HttpCode(HttpStatus.OK),
    UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_IMAGE_BYTES } })),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, UploadedFile()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], ReportIdentityController.prototype, "setLetterhead", null);
__decorate([
    RequirePermissions("branch:manage"),
    RequiresFeature("reports"),
    Delete(":id/report-identity/letterhead"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReportIdentityController.prototype, "clearLetterhead", null);
__decorate([
    RequirePermissions("branch:read"),
    Get(":id/report-identity/letterhead"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Res()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], ReportIdentityController.prototype, "letterhead", null);
__decorate([
    RequirePermissions("branch:read"),
    Get(":id/signatories"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReportIdentityController.prototype, "listSignatories", null);
__decorate([
    RequirePermissions("branch:manage"),
    RequiresFeature("reports"),
    Post(":id/signatories"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, CreateSignatoryDto]),
    __metadata("design:returntype", void 0)
], ReportIdentityController.prototype, "addSignatory", null);
__decorate([
    RequirePermissions("branch:manage"),
    RequiresFeature("reports"),
    Put(":id/signatories/:signatoryId"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Param("signatoryId", ParseUUIDPipe)),
    __param(3, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, UpdateSignatoryDto]),
    __metadata("design:returntype", void 0)
], ReportIdentityController.prototype, "updateSignatory", null);
__decorate([
    RequirePermissions("branch:manage"),
    RequiresFeature("reports"),
    Delete(":id/signatories/:signatoryId"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Param("signatoryId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], ReportIdentityController.prototype, "retireSignatory", null);
__decorate([
    RequirePermissions("branch:manage"),
    RequiresFeature("reports"),
    Post(":id/signatories/:signatoryId/signature"),
    HttpCode(HttpStatus.OK),
    UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_IMAGE_BYTES } })),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Param("signatoryId", ParseUUIDPipe)),
    __param(3, UploadedFile()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object]),
    __metadata("design:returntype", void 0)
], ReportIdentityController.prototype, "setSignature", null);
__decorate([
    RequirePermissions("branch:read"),
    Get(":id/signatories/:signatoryId/signature"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Param("signatoryId", ParseUUIDPipe)),
    __param(3, Res()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object]),
    __metadata("design:returntype", Promise)
], ReportIdentityController.prototype, "signature", null);
ReportIdentityController = __decorate([
    Controller({ path: "branches", version: "1" }),
    __metadata("design:paramtypes", [ReportIdentityService,
        FilesService])
], ReportIdentityController);
export { ReportIdentityController };
function assertUpload(file) {
    if (!file) {
        throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message: `Attach an image as the "file" field, at most ${String(MAX_IMAGE_BYTES / 1024 / 1024)} MB.`,
        });
    }
    return { mimeType: file.mimetype, bytes: file.buffer };
}
async function sendFile(files, tenant, fileId, response) {
    const { file, bytes } = await files.read(tenant, fileId);
    response
        .status(HttpStatus.OK)
        .setHeader("Content-Type", file.mimeType)
        .setHeader("Content-Length", file.size)
        .setHeader("Cache-Control", "no-store")
        .send(bytes);
}
//# sourceMappingURL=report-identity.controller.js.map