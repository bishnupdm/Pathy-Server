import { BadRequestException, Injectable } from "@nestjs/common";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { CatalogueService } from "./catalogue.service.js";
import { Container } from "./entities/container.entity.js";
import { Department } from "./entities/department.entity.js";
import { ReferenceRange } from "./entities/reference-range.entity.js";
import { SampleType } from "./entities/sample-type.entity.js";
import { TestParameterOption } from "./entities/test-parameter-option.entity.js";
import { TestParameter } from "./entities/test-parameter.entity.js";
import { Test } from "./entities/test.entity.js";
import type { CreateTestDto, UpdateTestDto } from "./dto/test.dto.js";

@Injectable()
export class TestsService {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly repositories: TenantRepositoryFactory,
  ) {}

  async create(context: TenantContext, dto: CreateTestDto): Promise<Test> {
    await this.assertReferencesOwned(context, dto);
    return this.catalogue.create(Test, context, { ...dto });
  }

  async update(context: TenantContext, id: string, dto: UpdateTestDto): Promise<Test> {
    await this.assertReferencesOwned(context, dto);
    return this.catalogue.update(Test, context, id, { ...dto });
  }

  /**
   * A test with its parameters, each with its options and current range.
   *
   * This is what a result-entry screen needs in one call, and what Phase 11
   * will read to know how to validate an entered value.
   */
  async detail(context: TenantContext, testId: string) {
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
            // Only the ranges currently in force.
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

  /**
   * Every referenced record must belong to the caller's laboratory.
   *
   * The composite foreign keys would refuse the write anyway, but a
   * constraint violation surfaces as a 500 with a driver message. Checking
   * first turns "this department is not yours" into an ordinary 404
   * (docs/MULTI_TENANCY.md §22).
   */
  private async assertReferencesOwned(
    context: TenantContext,
    dto: { departmentId?: string; sampleTypeId?: string; containerId?: string },
  ): Promise<void> {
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

  /** Parameters belong to a test; the test must be the caller's. */
  async assertTestOwned(context: TenantContext, testId: string): Promise<void> {
    await this.repositories.for(Test, context).assertOwns(testId);
  }

  async assertParameterOwned(context: TenantContext, parameterId: string): Promise<TestParameter> {
    return this.repositories.for(TestParameter, context).findByIdOrFail(parameterId);
  }

  /**
   * Options only make sense on an OPTION parameter — storing them elsewhere
   * would create configuration nothing reads.
   */
  assertOptionParameter(parameter: TestParameter): void {
    if (parameter.dataType !== "OPTION") {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: `Parameter "${parameter.name}" has data type ${parameter.dataType}; options apply only to OPTION parameters.`,
      });
    }
  }
}
