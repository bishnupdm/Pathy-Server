import { BadRequestException, Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { Test } from "./entities/test.entity.js";
import { TestParameter } from "./entities/test-parameter.entity.js";
import { FormulaService } from "./formula.service.js";
import { ReferenceRangesService } from "./reference-ranges.service.js";
import { powerBetween, powerOfTen, sameQuantity, unitChoices } from "./unit-choices.js";

/** A value, and the power of ten that takes it to the unit it is wanted in. */
export interface Conversion {
  value: string | null;
  power: number;
}

/**
 * Changing the unit a test is entered in (docs/UI_IMPLEMENTATION_PLAN.md §BM).
 *
 * A unit is never only a label. The normal range beside it, the critical limits
 * and every formula that reads the value are in that unit too, so all of them
 * move in the transaction that changes it. What was already stated is left
 * alone: a result carries its own unit and names its own range.
 */
@Injectable()
export class UnitsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly repositories: TenantRepositoryFactory,
    private readonly formulas: FormulaService,
    private readonly ranges: ReferenceRangesService,
  ) {}

  /**
   * Enter this parameter in `unit` from now on, for every patient.
   *
   * The same thing measured by the laboratory's other tests moves with it, so
   * haemoglobin alone and haemoglobin in a CBC are never read in two units.
   * Only where the specimen is the same: white cells in blood and in spinal
   * fluid share a name and are not counted in the same unit.
   */
  async change(
    manager: EntityManager,
    context: TenantContext,
    chosen: TestParameter,
    unit: string,
  ): Promise<void> {
    if (powerBetween(chosen, chosen.unit, unit) === null) {
      const choices = unitChoices(chosen);
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          choices.length === 0
            ? `The unit of ${chosen.name} is changed in Settings, under Tests.`
            : `${chosen.name} can be entered in ${choices.join(" or ")}.`,
      });
    }

    const parameters = this.repositories.inTransaction(TestParameter, context, manager);
    const alike = (await parameters.find({ where: { dataType: "NUMERIC" } })).filter((parameter) =>
      sameQuantity(parameter, chosen),
    );
    const tests = await this.repositories.inTransaction(Test, context, manager).find({
      where: { id: In([...new Set(alike.map((parameter) => parameter.testId))]) },
    });
    const specimen = tests.find((test) => test.id === chosen.testId)?.sampleTypeId;
    const testIds = tests.filter((test) => test.sampleTypeId === specimen).map((test) => test.id);

    // Read again under a lock. A submission holds its own test's parameters the
    // same way, in the same order, so it is flagged against one unit or the
    // other and never against half of each.
    const held = await parameters.find({
      where: { testId: In(testIds) },
      order: { testId: "ASC", displayOrder: "ASC", name: "ASC", id: "ASC" },
      lock: { mode: "for_no_key_update" },
    });

    const moved = new Map<string, number>();
    for (const parameter of held) {
      if (!sameQuantity(parameter, chosen)) continue;
      const power = powerBetween(parameter, parameter.unit, unit);
      if (power !== null && power !== 0) moved.set(parameter.id, power);
    }

    for (const parameter of held) {
      const own = moved.get(parameter.id) ?? 0;
      const formula =
        parameter.formula === null
          ? null
          : this.formulas.rescale(
              parameter.formula,
              new Map(
                held
                  .filter((other) => other.testId === parameter.testId && moved.has(other.id))
                  .map((other) => [other.code, moved.get(other.id) ?? 0]),
              ),
              own,
            );

      if (own === 0 && formula === parameter.formula) continue;
      await parameters.update({ id: parameter.id }, { formula, ...(own === 0 ? {} : { unit }) });
      if (own !== 0) await this.ranges.convert(manager, context, parameter.id, powerOfTen(own));
    }
  }

  /**
   * Each value × its power of ten, in PostgreSQL over NUMERIC.
   *
   * To the four places a value is stored with, unless it is wanted for a
   * formula, which takes it whole. Costs nothing when there is nothing to
   * convert, which is nearly always.
   */
  async convert(
    conversions: readonly Conversion[],
    { whole = false, manager }: { whole?: boolean; manager?: EntityManager } = {},
  ): Promise<(string | null)[]> {
    const values = conversions.map(({ value }) => value);
    if (conversions.every(({ value, power }) => value === null || power === 0)) return values;

    const rows = await (manager ?? this.dataSource.manager).query<{ value: string | null }[]>(
      `
        SELECT CASE
                 WHEN c."factor" = '1' THEN c."value"
                 WHEN $3 THEN CAST(CAST(c."value" AS numeric) * CAST(c."factor" AS numeric) AS text)
                 ELSE CAST(ROUND(CAST(c."value" AS numeric) * CAST(c."factor" AS numeric), 4) AS text)
               END AS value
        FROM unnest(CAST($1 AS text[]), CAST($2 AS text[]))
             WITH ORDINALITY AS c("value", "factor", "at")
        ORDER BY c."at"
      `,
      [values, conversions.map(({ power }) => powerOfTen(power)), whole],
    );

    return rows.map((row) => row.value);
  }
}
