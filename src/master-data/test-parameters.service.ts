import { ConflictException, Injectable } from "@nestjs/common";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { CreateReferenceRangeDto } from "./dto/reference-range.dto.js";
import type {
  CreateParameterOptionDto,
  CreateTestParameterDto,
  UpdateTestParameterDto,
} from "./dto/test.dto.js";
import type { ReferenceRange } from "./entities/reference-range.entity.js";
import { TestParameterOption } from "./entities/test-parameter-option.entity.js";
import { TestParameter } from "./entities/test-parameter.entity.js";
import { FormulaService } from "./formula.service.js";
import { ReferenceRangesService } from "./reference-ranges.service.js";
import { TestsService } from "./tests.service.js";

/**
 * Changing what a test measures: its parameters, their choices and their normal
 * ranges. A laboratory's own screens and the admin site both come here.
 */
@Injectable()
export class TestParametersService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly tests: TestsService,
    private readonly ranges: ReferenceRangesService,
    private readonly formulas: FormulaService,
  ) {}

  async create(
    context: TenantContext,
    testId: string,
    dto: CreateTestParameterDto,
  ): Promise<TestParameter> {
    await this.tests.assertTestOwned(context, testId);

    // Resolved rather than stored as sent: `is_calculated` and `formula`
    // are one fact stated twice and a CHECK refuses to hold them apart.
    const calculation = await this.formulas.resolveParameterFormula(context, testId, dto);

    return unlessTaken(`The code "${dto.code}" is already used in this test.`, () =>
      this.repositories.for(TestParameter, context).save({ ...dto, ...calculation, testId }),
    );
  }

  async update(
    context: TenantContext,
    testId: string,
    parameterId: string,
    dto: UpdateTestParameterDto,
  ): Promise<TestParameter> {
    const repository = this.repositories.for(TestParameter, context);
    const parameter = await repository.findByIdOrFail(parameterId);

    // Moving a parameter off NUMERIC breaks every formula reading it, and
    // the database cannot see that: the reference is a code inside a text
    // column, not a foreign key.
    if (dto.dataType !== undefined && dto.dataType !== "NUMERIC") {
      await this.formulas.assertNotDependedOn(context, parameter, `changed to ${dto.dataType}`);
    }

    const defined = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    );
    const calculation = await this.formulas.resolveParameterFormula(
      context,
      testId,
      dto,
      parameter,
    );

    return repository.save({ ...parameter, ...defined, ...calculation });
  }

  /** What was removed. Its choices and ranges go with it (Phase 2 migration). */
  async remove(context: TenantContext, parameterId: string): Promise<TestParameter> {
    const repository = this.repositories.for(TestParameter, context);
    const parameter = await repository.findByIdOrFail(parameterId);

    await this.formulas.assertNotDependedOn(context, parameter, "deleted");
    await repository.delete({ id: parameterId });

    return parameter;
  }

  async addOption(
    context: TenantContext,
    parameterId: string,
    dto: CreateParameterOptionDto,
  ): Promise<TestParameterOption> {
    const parameter = await this.tests.assertParameterOwned(context, parameterId);
    this.tests.assertOptionParameter(parameter);

    return unlessTaken(`"${dto.value}" is already one of the choices.`, () =>
      this.repositories
        .for(TestParameterOption, context)
        .save({ ...dto, testParameterId: parameterId }),
    );
  }

  async removeOption(context: TenantContext, optionId: string): Promise<TestParameterOption> {
    const repository = this.repositories.for(TestParameterOption, context);
    const option = await repository.findByIdOrFail(optionId);
    await repository.delete({ id: optionId });

    return option;
  }

  /** Replaces the one this group has now (`ReferenceRangesService.supersede`). */
  async setRange(
    context: TenantContext,
    parameterId: string,
    dto: CreateReferenceRangeDto,
  ): Promise<ReferenceRange> {
    await this.tests.assertParameterOwned(context, parameterId);

    return this.ranges.supersede(context, parameterId, dto);
  }
}

async function unlessTaken<T>(message: string, save: () => Promise<T>): Promise<T> {
  try {
    return await save();
  } catch (error) {
    if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;
    throw new ConflictException({ code: ApiErrorCode.CONFLICT, message });
  }
}
