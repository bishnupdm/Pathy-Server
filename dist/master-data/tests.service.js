var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, Injectable } from "@nestjs/common";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { CatalogueService } from "./catalogue.service.js";
import { assertSpecimenStated, needsAttention } from "./specimen-configuration.js";
import { Container } from "./entities/container.entity.js";
import { Department } from "./entities/department.entity.js";
import { ReferenceRange } from "./entities/reference-range.entity.js";
import { SampleType } from "./entities/sample-type.entity.js";
import { TestParameterOption } from "./entities/test-parameter-option.entity.js";
import { TestParameter } from "./entities/test-parameter.entity.js";
import { Test } from "./entities/test.entity.js";
function statesSpecimen(dto) {
    return (dto.requiresSpecimen !== undefined ||
        dto.sampleTypeId !== undefined ||
        dto.containerId !== undefined);
}
let TestsService = class TestsService {
    catalogue;
    repositories;
    constructor(catalogue, repositories) {
        this.catalogue = catalogue;
        this.repositories = repositories;
    }
    list(context, query) {
        return this.catalogue.list(Test, context, query, {
            equals: {
                departmentId: query.departmentId,
                sampleTypeId: query.sampleTypeId,
                resultType: query.resultType,
            },
            where: query.attention ? needsAttention("record") : undefined,
        });
    }
    async create(context, dto) {
        await this.assertReferencesOwned(context, dto);
        if (statesSpecimen(dto)) {
            assertSpecimenStated({
                name: dto.name,
                requiresSpecimen: dto.requiresSpecimen ?? true,
                sampleTypeId: dto.sampleTypeId ?? null,
            });
        }
        return this.catalogue.create(Test, context, { ...dto });
    }
    async update(context, id, dto) {
        await this.assertReferencesOwned(context, dto);
        if (statesSpecimen(dto)) {
            const stored = await this.repositories.for(Test, context).findByIdOrFail(id);
            assertSpecimenStated({
                name: dto.name ?? stored.name,
                requiresSpecimen: dto.requiresSpecimen ?? stored.requiresSpecimen,
                sampleTypeId: dto.sampleTypeId === undefined ? stored.sampleTypeId : dto.sampleTypeId,
            });
        }
        return this.catalogue.update(Test, context, id, { ...dto });
    }
    async detail(context, testId) {
        const test = await this.repositories.for(Test, context).findByIdOrFail(testId);
        const parameters = await this.repositories
            .for(TestParameter, context)
            .find({ where: { testId }, order: { displayOrder: "ASC", name: "ASC" } });
        const parameterIds = parameters.map((parameter) => parameter.id);
        const [options, ranges] = await Promise.all([
            parameterIds.length > 0
                ? this.repositories
                    .for(TestParameterOption, context)
                    .createQueryBuilder("option")
                    .andWhere("option.testParameterId IN (:...parameterIds)", { parameterIds })
                    .orderBy("option.displayOrder", "ASC")
                    .getMany()
                : Promise.resolve([]),
            parameterIds.length > 0
                ? this.repositories
                    .for(ReferenceRange, context)
                    .createQueryBuilder("range")
                    .andWhere("range.testParameterId IN (:...parameterIds)", { parameterIds })
                    .andWhere("range.effectiveTo IS NULL")
                    .getMany()
                : Promise.resolve([]),
        ]);
        return {
            ...test,
            parameters: parameters.map((parameter) => ({
                ...parameter,
                options: options.filter((option) => option.testParameterId === parameter.id),
                referenceRanges: ranges.filter((range) => range.testParameterId === parameter.id),
            })),
        };
    }
    async assertReferencesOwned(context, dto) {
        if (dto.departmentId) {
            await this.repositories.for(Department, context).assertOwns(dto.departmentId);
        }
        if (dto.sampleTypeId) {
            await this.repositories.for(SampleType, context).assertOwns(dto.sampleTypeId);
        }
        if (dto.containerId) {
            await this.repositories.for(Container, context).assertOwns(dto.containerId);
        }
    }
    async assertTestOwned(context, testId) {
        await this.repositories.for(Test, context).assertOwns(testId);
    }
    async assertParameterOwned(context, parameterId) {
        return this.repositories.for(TestParameter, context).findByIdOrFail(parameterId);
    }
    assertOptionParameter(parameter) {
        if (parameter.dataType !== "OPTION") {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: `Parameter "${parameter.name}" has data type ${parameter.dataType}; options apply only to OPTION parameters.`,
            });
        }
    }
};
TestsService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [CatalogueService,
        TenantRepositoryFactory])
], TestsService);
export { TestsService };
//# sourceMappingURL=tests.service.js.map