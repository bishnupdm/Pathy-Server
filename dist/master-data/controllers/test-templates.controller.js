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
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, } from "@nestjs/common";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import { CreateTestTemplateDto, UpdateTestTemplateDto } from "../dto/result-configuration.dto.js";
import { TestTemplate } from "../entities/test-template.entity.js";
import { TestsService } from "../tests.service.js";
let TestTemplatesController = class TestTemplatesController {
    repositories;
    tests;
    constructor(repositories, tests) {
        this.repositories = repositories;
        this.tests = tests;
    }
    async list(tenant, testId) {
        await this.tests.assertTestOwned(tenant, testId);
        return this.repositories
            .for(TestTemplate, tenant)
            .find({ where: { testId }, order: { kind: "ASC", displayOrder: "ASC", title: "ASC" } });
    }
    async create(tenant, testId, dto) {
        await this.tests.assertTestOwned(tenant, testId);
        return this.repositories.for(TestTemplate, tenant).save({ ...dto, testId });
    }
    async update(tenant, templateId, dto) {
        const repository = this.repositories.for(TestTemplate, tenant);
        const template = await repository.findByIdOrFail(templateId);
        const defined = Object.fromEntries(Object.entries(dto).filter(([, value]) => value !== undefined));
        return repository.save({ ...template, ...defined });
    }
    async remove(tenant, templateId) {
        const repository = this.repositories.for(TestTemplate, tenant);
        await repository.findByIdOrFail(templateId);
        await repository.delete({ id: templateId });
        return { deleted: true };
    }
};
__decorate([
    RequirePermissions("masterdata:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Param("testId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], TestTemplatesController.prototype, "list", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Param("testId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, CreateTestTemplateDto]),
    __metadata("design:returntype", Promise)
], TestTemplatesController.prototype, "create", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Patch(":templateId"),
    __param(0, CurrentTenant()),
    __param(1, Param("templateId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateTestTemplateDto]),
    __metadata("design:returntype", Promise)
], TestTemplatesController.prototype, "update", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Delete(":templateId"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("templateId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], TestTemplatesController.prototype, "remove", null);
TestTemplatesController = __decorate([
    Controller({ path: "tests/:testId/templates", version: "1" }),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        TestsService])
], TestTemplatesController);
export { TestTemplatesController };
//# sourceMappingURL=test-templates.controller.js.map