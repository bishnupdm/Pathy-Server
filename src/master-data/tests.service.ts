import { BadRequestException, Injectable } from "@nestjs/common";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { CatalogueService } from "./catalogue.service.js";
import { assertSpecimenStated, needsAttention } from "./specimen-configuration.js";
import { Container } from "./entities/container.entity.js";
import { Department } from "./entities/department.entity.js";
import { ReferenceRange } from "./entities/reference-range.entity.js";
import { SampleType } from "./entities/sample-type.entity.js";
import { TestParameterOption } from "./entities/test-parameter-option.entity.js";
import { TestParameter } from "./entities/test-parameter.entity.js";
import { Test } from "./entities/test.entity.js";
import type { CreateTestDto, TestQueryDto, UpdateTestDto } from "./dto/test.dto.js";

/**
 * Whether this body says anything at all about the test's specimen.
 *
 * The three fields are one statement: `requires_specimen` and
 * `sample_type_id` only mean anything together (see
 * `needsSpecimenConfiguration`), and a container belongs to a specimen
 * type. So a request touching any of them is taken to be configuring the
 * specimen and is held to stating it completely — while one touching none
 * of them is about other fields and is not.
 */
function statesSpecimen(dto: {
  requiresSpecimen?: boolean;
  sampleTypeId?: string | null;
  containerId?: string | null;
}): boolean {
  return (
    dto.requiresSpecimen !== undefined ||
    dto.sampleTypeId !== undefined ||
    dto.containerId !== undefined
  );
}

@Injectable()
export class TestsService {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly repositories: TenantRepositoryFactory,
  ) {}

  list(context: TenantContext, query: TestQueryDto): Promise<Paginated<Test>> {
    return this.catalogue.list(Test, context, query, {
      equals: {
        departmentId: query.departmentId,
        sampleTypeId: query.sampleTypeId,
        resultType: query.resultType,
      },
      where: query.attention ? needsAttention("record") : undefined,
    });
  }

  async create(context: TenantContext, dto: CreateTestDto): Promise<Test> {
    await this.assertReferencesOwned(context, dto);

    if (statesSpecimen(dto)) {
      assertSpecimenStated({
        name: dto.name,
        // The column's own default, so a body that names a container and a
        // `requiresSpecimen` it leaves out is read the way the database
        // would read it.
        requiresSpecimen: dto.requiresSpecimen ?? true,
        sampleTypeId: dto.sampleTypeId ?? null,
      });
    }

    return this.catalogue.create(Test, context, { ...dto });
  }

  /**
   * Update, refusing a patch that would leave the specimen pair unorderable.
   *
   * The check is against the **resulting** row, not the body: a patch
   * clearing `sampleTypeId` on a test that still requires a specimen is the
   * same misconfiguration as creating one, and a patch setting
   * `requiresSpecimen` to true on a test that names no type is too.
   *
   * It only runs when the body says something about the specimen
   * (`statesSpecimen`). A patch that does not — repricing a test, correcting
   * its name — is left alone even on a row that is already unconfigured,
   * because refusing it would make the broken rows the `requires_specimen`
   * migration created uneditable.
   */
  async update(context: TenantContext, id: string, dto: UpdateTestDto): Promise<Test> {
    await this.assertReferencesOwned(context, dto);

    if (statesSpecimen(dto)) {
      const stored = await this.repositories.for(Test, context).findByIdOrFail(id);

      assertSpecimenStated({
        name: dto.name ?? stored.name,
        requiresSpecimen: dto.requiresSpecimen ?? stored.requiresSpecimen,
        // `undefined` is "not mentioned" and keeps the stored value; `null`
        // is "clear it" and is the only way the drawer can unset one.
        sampleTypeId: dto.sampleTypeId === undefined ? stored.sampleTypeId : dto.sampleTypeId,
      });
    }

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
    dto: {
      departmentId?: string | null;
      sampleTypeId?: string | null;
      containerId?: string | null;
    },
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
