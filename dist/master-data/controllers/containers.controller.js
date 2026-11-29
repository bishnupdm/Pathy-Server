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
import { CreateCatalogueItemDto, SetStatusDto, UpdateCatalogueItemDto, CatalogueQueryDto, } from "../dto/catalogue.dto.js";
import { Container } from "../entities/container.entity.js";
let ContainersController = class ContainersController {
    catalogue;
    constructor(catalogue) {
        this.catalogue = catalogue;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.catalogue.list(Container, tenant, query);
        return withMeta(rows, meta);
    }
    findOne(tenant, id) {
        return this.catalogue.findOne(Container, tenant, id);
    }
    create(tenant, dto) {
        return this.catalogue.create(Container, tenant, { ...dto });
    }
    update(tenant, id, dto) {
        return this.catalogue.update(Container, tenant, id, { ...dto });
    }
    setStatus(tenant, id, dto) {
        return this.catalogue.setStatus(Container, tenant, id, dto.status);
    }
    async remove(tenant, id) {
        await this.catalogue.remove(Container, tenant, id);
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
], ContainersController.prototype, "list", null);
__decorate([
    RequirePermissions("masterdata:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ContainersController.prototype, "findOne", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreateCatalogueItemDto]),
    __metadata("design:returntype", void 0)
], ContainersController.prototype, "create", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Patch(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateCatalogueItemDto]),
    __metadata("design:returntype", void 0)
], ContainersController.prototype, "update", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Put(":id/status"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetStatusDto]),
    __metadata("design:returntype", void 0)
], ContainersController.prototype, "setStatus", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Delete(":id"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ContainersController.prototype, "remove", null);
ContainersController = __decorate([
    Controller({ path: "containers", version: "1" }),
    __metadata("design:paramtypes", [CatalogueService])
], ContainersController);
export { ContainersController };
//# sourceMappingURL=containers.controller.js.map