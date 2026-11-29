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
import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import { CatalogueService } from "../catalogue.service.js";
import { CatalogueQueryDto, SetStatusDto } from "../dto/catalogue.dto.js";
import { CreatePackageDto, SetPackageTestsDto, UpdatePackageDto } from "../dto/package.dto.js";
import { Package } from "../entities/package.entity.js";
import { PackagesService } from "../packages.service.js";
let PackagesController = class PackagesController {
    catalogue;
    packages;
    constructor(catalogue, packages) {
        this.catalogue = catalogue;
        this.packages = packages;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.catalogue.list(Package, tenant, query);
        return withMeta(rows, meta);
    }
    findOne(tenant, id) {
        return this.packages.detail(tenant, id);
    }
    create(tenant, dto) {
        return this.packages.create(tenant, dto);
    }
    update(tenant, id, dto) {
        return this.catalogue.update(Package, tenant, id, { ...dto });
    }
    setTests(tenant, id, dto) {
        return this.packages.setTests(tenant, id, dto.testIds);
    }
    setStatus(tenant, id, dto) {
        return this.catalogue.setStatus(Package, tenant, id, dto.status);
    }
    async remove(tenant, id) {
        await this.catalogue.remove(Package, tenant, id);
        return { deleted: true };
    }
};
__decorate([
    RequirePermissions("masterdata:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CatalogueQueryDto]),
    __metadata("design:returntype", Promise)
], PackagesController.prototype, "list", null);
__decorate([
    RequirePermissions("masterdata:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PackagesController.prototype, "findOne", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreatePackageDto]),
    __metadata("design:returntype", void 0)
], PackagesController.prototype, "create", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Patch(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdatePackageDto]),
    __metadata("design:returntype", void 0)
], PackagesController.prototype, "update", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Put(":id/tests"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetPackageTestsDto]),
    __metadata("design:returntype", void 0)
], PackagesController.prototype, "setTests", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Put(":id/status"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetStatusDto]),
    __metadata("design:returntype", void 0)
], PackagesController.prototype, "setStatus", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Delete(":id"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PackagesController.prototype, "remove", null);
PackagesController = __decorate([
    Controller({ path: "packages", version: "1" }),
    __metadata("design:paramtypes", [CatalogueService,
        PackagesService])
], PackagesController);
export { PackagesController };
//# sourceMappingURL=packages.controller.js.map