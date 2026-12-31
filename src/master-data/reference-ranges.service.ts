import { BadRequestException, Injectable } from "@nestjs/common";
import { DataSource, In, IsNull } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import type { PatientGender } from "../database/entities/status.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ReferenceRange } from "./entities/reference-range.entity.js";
import type { CreateReferenceRangeDto } from "./dto/reference-range.dto.js";

/** Who a range is being resolved for. */
export interface ReferenceSubject {
  gender: PatientGender;
  /** `patients.date_of_birth`. Null when the patient's age is unknown. */
  dateOfBirth: string | null;
}

/**
 * The patient's age at `$3`, expressed in whatever unit the candidate row
 * uses — neonatal ranges are written in days, infant ranges in months.
 *
 * Computed by PostgreSQL rather than in JavaScript. `age()` knows about
 * month lengths and leap years; subtracting two dates as numbers does not,
 * and a paediatric range picked one day wrong is a wrong reference range on
 * a real report.
 *
 * Casts are spelled `CAST(x AS t)` throughout. `x::t` is ambiguous to
 * anything that rewrites parameters across a statement, and this file is
 * one raw statement away from that class of bug.
 */
const AGE_IN_RANGE_UNIT = `
  CASE rr."age_unit"
    WHEN 'DAY' THEN (CAST(CAST($3 AS timestamptz) AS date) - CAST($5 AS date))
    WHEN 'MONTH' THEN (
      EXTRACT(YEAR FROM age(CAST(CAST($3 AS timestamptz) AS date), CAST($5 AS date))) * 12
      + EXTRACT(MONTH FROM age(CAST(CAST($3 AS timestamptz) AS date), CAST($5 AS date)))
    )
    ELSE EXTRACT(YEAR FROM age(CAST(CAST($3 AS timestamptz) AS date), CAST($5 AS date)))
  END
`;

@Injectable()
export class ReferenceRangesService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly dataSource: DataSource,
  ) {}

  /** Ranges for a parameter — current ones by default, or the full history. */
  async list(
    context: TenantContext,
    parameterId: string,
    includeHistory: boolean,
  ): Promise<ReferenceRange[]> {
    const builder = this.repositories
      .for(ReferenceRange, context)
      .createQueryBuilder("range")
      .andWhere("range.testParameterId = :parameterId", { parameterId })
      .orderBy("range.effectiveFrom", "DESC");

    if (!includeHistory) builder.andWhere("range.effectiveTo IS NULL");

    return builder.getMany();
  }

  /**
   * Publish a new range, superseding the one it replaces.
   *
   * Reference ranges are versioned rather than edited
   * (docs/DATABASE.md §13). A revision closes the matching current range
   * with `effective_to = now` and inserts a new row carrying the next
   * version number, so a result reported under the old range can still be
   * reprinted with the interpretation it was given (docs/DATABASE.md §43).
   *
   * "Matching" means the same parameter, gender and age band: a laboratory
   * may hold several concurrent ranges for one parameter — paediatric and
   * adult, male and female — and revising one must not close the others.
   *
   * Both writes happen in one transaction; a superseded range with no
   * replacement would leave the parameter with no interpretation at all.
   *
   * `manager` joins a transaction already in progress instead of opening
   * one. A bulk import publishes every range inside the single transaction
   * that writes the catalogue, and work on a different connection would
   * commit independently of it — the same reason `resolveForParameters`
   * takes one.
   */
  async supersede(
    context: TenantContext,
    parameterId: string,
    dto: CreateReferenceRangeDto,
    manager?: EntityManager,
  ): Promise<ReferenceRange> {
    const gender = dto.gender ?? "ANY";
    const ageUnit = dto.ageUnit ?? "YEAR";
    const ageMin = dto.ageMin ?? null;
    const ageMax = dto.ageMax ?? null;

    // The two CHECK constraints, said in words.
    if (ageMin !== null && ageMax !== null && ageMin > ageMax) {
      throw refused("The first age is more than the last.");
    }
    if (dto.lowValue && dto.highValue && Number(dto.lowValue) > Number(dto.highValue)) {
      throw refused("The lowest normal value is more than the highest.");
    }

    const publish = async (manager: EntityManager): Promise<ReferenceRange> => {
      const repository = manager.getRepository(ReferenceRange);
      const now = new Date();

      const current = await repository.findOne({
        where: {
          tenantId: context.tenantId,
          testParameterId: parameterId,
          gender,
          // A nullable column matches NULL only through IsNull(); passing
          // null directly would compare with `= NULL`, which is never true.
          ageMin: ageMin === null ? IsNull() : ageMin,
          ageMax: ageMax === null ? IsNull() : ageMax,
          ageUnit,
          effectiveTo: IsNull(),
        },
      });

      if (current) {
        current.effectiveTo = now;
        await repository.save(current);
      }

      return repository.save(
        repository.create({
          tenantId: context.tenantId,
          testParameterId: parameterId,
          gender,
          ageMin,
          ageMax,
          ageUnit,
          lowValue: dto.lowValue ?? null,
          highValue: dto.highValue ?? null,
          criticalLow: dto.criticalLow ?? null,
          criticalHigh: dto.criticalHigh ?? null,
          effectiveFrom: now,
          effectiveTo: null,
          version: (current?.version ?? 0) + 1,
        }),
      );
    };

    return manager ? publish(manager) : this.dataSource.transaction(publish);
  }

  /**
   * Which range applied to each parameter, for this patient, on this date
   * (docs/PHASES.md Phase 11.2).
   *
   * Three things decide it, and all three are the requirement rather than a
   * convenience:
   *
   * - **Sex.** A row for the patient's own sex beats an `ANY` row.
   * - **Age on the day the specimen was taken**, not today and not the day
   *   somebody got round to entering the result. A patient whose date of
   *   birth was derived from a stated age resolves like any other: there is
   *   one column to compute an age from, deliberately
   *   (`patients.dob_is_estimated` records only that it was estimated).
   * - **The range in force on that date.** Ranges are time-bounded, so a
   *   result reported under last year's range keeps last year's
   *   interpretation when the report is reprinted (docs/DATABASE.md §13,
   *   §43).
   *
   * Where several rows still match, the most specific wins: exact sex
   * before `ANY`, an age band before an unbounded row, then the most
   * recently effective, then the latest version, which is the one in the unit
   * the test is entered in now (`convert`). A patient with no date of birth matches only rows
   * with no age bounds — an unknown age is not an excuse to apply an adult
   * range to an infant.
   *
   * Parameters with no applicable range are simply absent from the map.
   * That is an ordinary state: it means the value is reported without an
   * interpretation, which is different from reporting it as normal.
   */
  async resolveForParameters(
    context: TenantContext,
    parameterIds: readonly string[],
    subject: ReferenceSubject,
    at: Date,
    manager?: EntityManager,
  ): Promise<Map<string, ReferenceRange>> {
    if (parameterIds.length === 0) return new Map();

    const runner = manager ?? this.dataSource.manager;

    const rows = await runner.query<{ parameter_id: string; range_id: string }[]>(
      `
        SELECT DISTINCT ON (rr."test_parameter_id")
               rr."test_parameter_id" AS parameter_id,
               rr."id"                AS range_id
        FROM "reference_ranges" rr
        WHERE rr."tenant_id" = $1
          AND rr."test_parameter_id" = ANY(CAST($2 AS uuid[]))
          AND rr."effective_from" <= CAST($3 AS timestamptz)
          AND (rr."effective_to" IS NULL OR rr."effective_to" > CAST($3 AS timestamptz))
          AND (rr."gender" = 'ANY' OR rr."gender" = $4)
          AND (rr."age_min" IS NULL OR (${AGE_IN_RANGE_UNIT}) >= rr."age_min")
          AND (rr."age_max" IS NULL OR (${AGE_IN_RANGE_UNIT}) <= rr."age_max")
        ORDER BY rr."test_parameter_id",
                 CASE WHEN rr."gender" = 'ANY' THEN 1 ELSE 0 END,
                 CASE WHEN rr."age_min" IS NULL AND rr."age_max" IS NULL THEN 1 ELSE 0 END,
                 rr."effective_from" DESC,
                 rr."version" DESC
      `,
      [context.tenantId, [...parameterIds], at, subject.gender, subject.dateOfBirth],
    );

    if (rows.length === 0) return new Map();

    // Hydrated through the scoped repository rather than from the raw rows:
    // the tenant predicate is forced on there and cannot be forgotten here.
    // On the caller's own connection: a second one, asked for while the first
    // is held, is never given where the pool is that small.
    const ranges = await (
      manager
        ? this.repositories.inTransaction(ReferenceRange, context, manager)
        : this.repositories.for(ReferenceRange, context)
    ).find({ where: { id: In(rows.map((row) => row.range_id)) } });

    const byId = new Map(ranges.map((range) => [range.id, range]));
    const resolved = new Map<string, ReferenceRange>();

    for (const row of rows) {
      const range = byId.get(row.range_id);
      if (range) resolved.set(row.parameter_id, range);
    }

    return resolved;
  }

  /**
   * Restate every range of a parameter whose unit moved by `factor`.
   *
   * A new version of each, over the **same period** as the one it restates,
   * because the normal range did not change: only how it is written did. A
   * specimen drawn last week and entered today has to be read against it as
   * well, and a version dated from now would not be found for it. The rows it
   * replaces stay, for the results that name them.
   */
  async convert(
    manager: EntityManager,
    context: TenantContext,
    parameterId: string,
    factor: string,
  ): Promise<void> {
    await manager.query(
      `
        WITH latest AS (
          SELECT DISTINCT ON (rr."gender", rr."age_min", rr."age_max", rr."age_unit",
                              rr."effective_from")
                 rr.*
          FROM "reference_ranges" rr
          WHERE rr."tenant_id" = $1 AND rr."test_parameter_id" = $2
          ORDER BY rr."gender", rr."age_min", rr."age_max", rr."age_unit",
                   rr."effective_from", rr."version" DESC
        ),
        restated AS (
          INSERT INTO "reference_ranges" (
            "tenant_id", "test_parameter_id", "gender", "age_min", "age_max", "age_unit",
            "low_value", "high_value", "critical_low", "critical_high",
            "effective_from", "effective_to", "version"
          )
          SELECT l."tenant_id", l."test_parameter_id",
                 l."gender", l."age_min", l."age_max", l."age_unit",
                 ROUND(l."low_value" * CAST($3 AS numeric), 4),
                 ROUND(l."high_value" * CAST($3 AS numeric), 4),
                 ROUND(l."critical_low" * CAST($3 AS numeric), 4),
                 ROUND(l."critical_high" * CAST($3 AS numeric), 4),
                 l."effective_from", l."effective_to",
                 (SELECT max("version") + 1 FROM latest)
          FROM latest l
        )
        UPDATE "reference_ranges" rr
           SET "effective_to" = GREATEST(now(), rr."effective_from" + interval '1 millisecond'),
               "updated_at" = now()
         WHERE rr."tenant_id" = $1
           AND rr."test_parameter_id" = $2
           AND rr."effective_to" IS NULL
      `,
      [context.tenantId, parameterId, factor],
    );
  }

  /**
   * Retire a range without replacing it.
   *
   * Closes it rather than deleting it: the row is the record of how results
   * were interpreted while it was in force.
   */
  async retire(context: TenantContext, rangeId: string): Promise<ReferenceRange> {
    const repository = this.repositories.for(ReferenceRange, context);
    const range = await repository.findByIdOrFail(rangeId);

    if (range.effectiveTo === null) {
      range.effectiveTo = new Date();
      await repository.save(range);
    }

    return range;
  }
}

const refused = (message: string) =>
  new BadRequestException({ code: ApiErrorCode.VALIDATION_FAILED, message });
