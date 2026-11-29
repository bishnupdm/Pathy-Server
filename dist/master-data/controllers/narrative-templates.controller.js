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
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, } from "@nestjs/common";
import { IsOptional, IsUUID } from "class-validator";
import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import { CatalogueService } from "../catalogue.service.js";
import { CatalogueQueryDto, SetStatusDto } from "../dto/catalogue.dto.js";
import { CreateNarrativeTemplateDto, UpdateNarrativeTemplateDto, } from "../dto/result-configuration.dto.js";
import { NarrativeTemplate } from "../entities/narrative-template.entity.js";
import { SampleType } from "../entities/sample-type.entity.js";
class NarrativeTemplateQueryDto extends CatalogueQueryDto {
    sampleTypeId;
}
__decorate([
    IsOptional(),
    IsUUID(),
    __metadata("design:type", String)
], NarrativeTemplateQueryDto.prototype, "sampleTypeId", void 0);
let NarrativeTemplatesController = class NarrativeTemplatesController {
    catalogue;
    repositories;
    constructor(catalogue, repositories) {
        this.catalogue = catalogue;
        this.repositories = repositories;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.catalogue.list(NarrativeTemplate, tenant, query, {
            equals: { sampleTypeId: query.sampleTypeId },
        });
        return withMeta(rows, meta);
    }
    findOne(tenant, id) {
        return this.catalogue.findOne(NarrativeTemplate, tenant, id);
    }
    async create(tenant, dto) {
        await this.assertSampleTypeOwned(tenant, dto.sampleTypeId);
        return this.catalogue.create(NarrativeTemplate, tenant, { ...dto });
    }
    async update(tenant, id, dto) {
        await this.assertSampleTypeOwned(tenant, dto.sampleTypeId);
        return this.catalogue.update(NarrativeTemplate, tenant, id, { ...dto });
    }
    setStatus(tenant, id, dto) {
        return this.catalogue.setStatus(NarrativeTemplate, tenant, id, dto.status);
    }
    async remove(tenant, id) {
        await this.catalogue.remove(NarrativeTemplate, tenant, id);
        return { deleted: true };
    }
    async assertSampleTypeOwned(tenant, sampleTypeId) {
        if (sampleTypeId)
            await this.repositories.for(SampleType, tenant).assertOwns(sampleTypeId);
    }
};
__decorate([
    RequirePermissions("masterdata:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, NarrativeTemplateQueryDto]),
    __metadata("design:returntype", Promise)
], NarrativeTemplatesController.prototype, "list", null);
__decorate([
    RequirePermissions("masterdata:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], NarrativeTemplatesController.prototype, "findOne", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreateNarrativeTemplateDto]),
    __metadata("design:returntype", Promise)
], NarrativeTemplatesController.prototype, "create", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Patch(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateNarrativeTemplateDto]),
    __metadata("design:returntype", Promise)
], NarrativeTemplatesController.prototype, "update", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Put(":id/status"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetStatusDto]),
    __metadata("design:returntype", void 0)
], NarrativeTemplatesController.prototype, "setStatus", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Delete(":id"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], NarrativeTemplatesController.prototype, "remove", null);
NarrativeTemplatesController = __decorate([
    Controller({ path: "narrative-templates", version: "1" }),
    __metadata("design:paramtypes", [CatalogueService,
        TenantRepositoryFactory])
], NarrativeTemplatesController);
export { NarrativeTemplatesController };
//# sourceMappingURL=narrative-templates.controller.js.map