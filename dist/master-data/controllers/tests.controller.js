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
import { HEAVY, RequestCost } from "../../auth/decorators/request-cost.decorator.js";
import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import { CatalogueService } from "../catalogue.service.js";
import { SetStatusDto } from "../dto/catalogue.dto.js";
import { ImportTestsDto } from "../dto/test-import.dto.js";
import { CreateTestDto, TestQueryDto, UpdateTestDto } from "../dto/test.dto.js";
import { Test } from "../entities/test.entity.js";
import { needsAttention } from "../specimen-configuration.js";
import { TestImportService } from "../test-import.service.js";
import { TestsService } from "../tests.service.js";
let TestsController = class TestsController {
    catalogue;
    tests;
    imports;
    constructor(catalogue, tests, imports) {
        this.catalogue = catalogue;
        this.tests = tests;
        this.imports = imports;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.catalogue.list(Test, tenant, query, {
            equals: {
                departmentId: query.departmentId,
                sampleTypeId: query.sampleTypeId,
                resultType: query.resultType,
            },
            where: query.attention ? needsAttention("record") : undefined,
        });
        return withMeta(rows, meta);
    }
    findOne(tenant, id) {
        return this.tests.detail(tenant, id);
    }
    create(tenant, dto) {
        return this.tests.create(tenant, dto);
    }
    importTests(tenant, dto) {
        return this.imports.importTests(tenant, dto);
    }
    update(tenant, id, dto) {
        return this.tests.update(tenant, id, dto);
    }
    setStatus(tenant, id, dto) {
        return this.catalogue.setStatus(Test, tenant, id, dto.status);
    }
    async remove(tenant, id) {
        await this.catalogue.remove(Test, tenant, id);
        return { deleted: true };
    }
};
__decorate([
    RequirePermissions("masterdata:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, TestQueryDto]),
    __metadata("design:returntype", Promise)
], TestsController.prototype, "list", null);
__decorate([
    RequirePermissions("masterdata:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], TestsController.prototype, "findOne", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreateTestDto]),
    __metadata("design:returntype", void 0)
], TestsController.prototype, "create", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    RequestCost(HEAVY),
    Post("import"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, ImportTestsDto]),
    __metadata("design:returntype", void 0)
], TestsController.prototype, "importTests", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Patch(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateTestDto]),
    __metadata("design:returntype", void 0)
], TestsController.prototype, "update", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Put(":id/status"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetStatusDto]),
    __metadata("design:returntype", void 0)
], TestsController.prototype, "setStatus", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Delete(":id"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], TestsController.prototype, "remove", null);
TestsController = __decorate([
    Controller({ path: "tests", version: "1" }),
    __metadata("design:paramtypes", [CatalogueService,
        TestsService,
        TestImportService])
], TestsController);
export { TestsController };
//# sourceMappingURL=tests.controller.js.map