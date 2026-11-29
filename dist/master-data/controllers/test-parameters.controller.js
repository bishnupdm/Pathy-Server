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
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, } from "@nestjs/common";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import { CreateReferenceRangeDto } from "../dto/reference-range.dto.js";
import { CreateParameterOptionDto, CreateTestParameterDto, UpdateTestParameterDto, } from "../dto/test.dto.js";
import { FormulaService } from "../formula.service.js";
import { TestParameterOption } from "../entities/test-parameter-option.entity.js";
import { TestParameter } from "../entities/test-parameter.entity.js";
import { ReferenceRangesService } from "../reference-ranges.service.js";
import { TestsService } from "../tests.service.js";
let TestParametersController = class TestParametersController {
    repositories;
    tests;
    ranges;
    formulas;
    constructor(repositories, tests, ranges, formulas) {
        this.repositories = repositories;
        this.tests = tests;
        this.ranges = ranges;
        this.formulas = formulas;
    }
    async list(tenant, testId) {
        await this.tests.assertTestOwned(tenant, testId);
        return this.repositories
            .for(TestParameter, tenant)
            .find({ where: { testId }, order: { displayOrder: "ASC", name: "ASC" } });
    }
    async create(tenant, testId, dto) {
        await this.tests.assertTestOwned(tenant, testId);
        const calculation = await this.formulas.resolveParameterFormula(tenant, testId, dto);
        return this.repositories.for(TestParameter, tenant).save({ ...dto, ...calculation, testId });
    }
    async update(tenant, testId, parameterId, dto) {
        const repository = this.repositories.for(TestParameter, tenant);
        const parameter = await repository.findByIdOrFail(parameterId);
        if (dto.dataType !== undefined && dto.dataType !== "NUMERIC") {
            await this.formulas.assertNotDependedOn(tenant, parameter, `changed to ${dto.dataType}`);
        }
        const defined = Object.fromEntries(Object.entries(dto).filter(([, value]) => value !== undefined));
        const calculation = await this.formulas.resolveParameterFormula(tenant, testId, dto, parameter);
        return repository.save({ ...parameter, ...defined, ...calculation });
    }
    async remove(tenant, parameterId) {
        const repository = this.repositories.for(TestParameter, tenant);
        const parameter = await repository.findByIdOrFail(parameterId);
        await this.formulas.assertNotDependedOn(tenant, parameter, "deleted");
        await repository.delete({ id: parameterId });
        return { deleted: true };
    }
    async listOptions(tenant, parameterId) {
        await this.tests.assertParameterOwned(tenant, parameterId);
        return this.repositories
            .for(TestParameterOption, tenant)
            .find({ where: { testParameterId: parameterId }, order: { displayOrder: "ASC" } });
    }
    async addOption(tenant, parameterId, dto) {
        const parameter = await this.tests.assertParameterOwned(tenant, parameterId);
        this.tests.assertOptionParameter(parameter);
        return this.repositories
            .for(TestParameterOption, tenant)
            .save({ ...dto, testParameterId: parameterId });
    }
    async removeOption(tenant, optionId) {
        const repository = this.repositories.for(TestParameterOption, tenant);
        await repository.findByIdOrFail(optionId);
        await repository.delete({ id: optionId });
        return { deleted: true };
    }
    async listRanges(tenant, parameterId, history) {
        await this.tests.assertParameterOwned(tenant, parameterId);
        return this.ranges.list(tenant, parameterId, history === "true");
    }
    async publishRange(tenant, parameterId, dto) {
        await this.tests.assertParameterOwned(tenant, parameterId);
        return this.ranges.supersede(tenant, parameterId, dto);
    }
    retireRange(tenant, rangeId) {
        return this.ranges.retire(tenant, rangeId);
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
], TestParametersController.prototype, "list", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Param("testId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, CreateTestParameterDto]),
    __metadata("design:returntype", Promise)
], TestParametersController.prototype, "create", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Patch(":parameterId"),
    __param(0, CurrentTenant()),
    __param(1, Param("testId", ParseUUIDPipe)),
    __param(2, Param("parameterId", ParseUUIDPipe)),
    __param(3, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, UpdateTestParameterDto]),
    __metadata("design:returntype", Promise)
], TestParametersController.prototype, "update", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Delete(":parameterId"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("parameterId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], TestParametersController.prototype, "remove", null);
__decorate([
    RequirePermissions("masterdata:read"),
    Get(":parameterId/options"),
    __param(0, CurrentTenant()),
    __param(1, Param("parameterId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], TestParametersController.prototype, "listOptions", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Post(":parameterId/options"),
    __param(0, CurrentTenant()),
    __param(1, Param("parameterId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, CreateParameterOptionDto]),
    __metadata("design:returntype", Promise)
], TestParametersController.prototype, "addOption", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Delete(":parameterId/options/:optionId"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("optionId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], TestParametersController.prototype, "removeOption", null);
__decorate([
    RequirePermissions("masterdata:read"),
    Get(":parameterId/reference-ranges"),
    __param(0, CurrentTenant()),
    __param(1, Param("parameterId", ParseUUIDPipe)),
    __param(2, Query("history")),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", Promise)
], TestParametersController.prototype, "listRanges", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Post(":parameterId/reference-ranges"),
    __param(0, CurrentTenant()),
    __param(1, Param("parameterId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, CreateReferenceRangeDto]),
    __metadata("design:returntype", Promise)
], TestParametersController.prototype, "publishRange", null);
__decorate([
    RequirePermissions("masterdata:manage"),
    Delete(":parameterId/reference-ranges/:rangeId"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("rangeId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], TestParametersController.prototype, "retireRange", null);
TestParametersController = __decorate([
    Controller({ path: "tests/:testId/parameters", version: "1" }),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        TestsService,
        ReferenceRangesService,
        FormulaService])
], TestParametersController);
export { TestParametersController };
//# sourceMappingURL=test-parameters.controller.js.map