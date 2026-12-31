import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { CRITICAL_FLAGS } from "../database/entities/status.js";
import { ReferenceRange } from "../master-data/entities/reference-range.entity.js";
import { TestParameterOption } from "../master-data/entities/test-parameter-option.entity.js";
import { TestParameter } from "../master-data/entities/test-parameter.entity.js";
import { FormulaService } from "../master-data/formula.service.js";
import { ReferenceRangesService } from "../master-data/reference-ranges.service.js";
import { powerBetween, powerOfTen, unitChoices } from "../master-data/unit-choices.js";
import { UnitsService } from "../master-data/units.service.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { Order } from "../orders/entities/order.entity.js";
import { Sample } from "../samples/entities/sample.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantScopedRepository } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { AMENDABLE, ResultLifecycleService } from "./result-lifecycle.service.js";
import type { SheetContext } from "./result-lifecycle.service.js";
import { CriticalValueAcknowledgement } from "./entities/critical-value-acknowledgement.entity.js";
import { ResultVersion } from "./entities/result-version.entity.js";
import { Result } from "./entities/result.entity.js";
import { resultVersionView, resultView } from "./result.view.js";
import type { ResultDetailView, ResultView } from "./result.view.js";
import type {
  AcknowledgeCriticalValueDto,
  AmendResultsDto,
  ChangeUnitDto,
  RejectResultsDto,
  ResultValueDto,
  SaveResultsDto,
  SubmitResultsDto,
} from "./dto/result.dto.js";
import { sameValue, staleSheet } from "./stale-sheet.js";

/**
 * What a `NUMERIC` parameter will accept.
 *
 * `value_numeric` is `numeric(14,4)`: ten integer digits and four decimal
 * places. A longer value is refused here rather than allowed through to
 * PostgreSQL, which would either round it silently — changing a laboratory
 * measurement without telling anyone — or raise a numeric overflow in the
 * middle of a submission.
 */
const NUMERIC_VALUE = /^-?\d{1,10}(\.\d{1,4})?$/;

/** What a reference range means for a value, decided by PostgreSQL. */
const FLAG_FROM_RANGE = `
  CASE
    WHEN r."value_numeric" IS NULL THEN NULL
    ELSE (
      SELECT CASE
        WHEN rr."critical_low"  IS NOT NULL AND r."value_numeric" <= rr."critical_low"  THEN 'CRITICAL_LOW'
        WHEN rr."critical_high" IS NOT NULL AND r."value_numeric" >= rr."critical_high" THEN 'CRITICAL_HIGH'
        WHEN rr."low_value"     IS NOT NULL AND r."value_numeric" <  rr."low_value"     THEN 'LOW'
        WHEN rr."high_value"    IS NOT NULL AND r."value_numeric" >  rr."high_value"    THEN 'HIGH'
        ELSE 'NORMAL'
      END
      FROM "reference_ranges" rr
      WHERE rr."id" = r."reference_range_id" AND rr."tenant_id" = r."tenant_id"
    )
  END
`;

/**
 * How far a stored number is from the unit its parameter is entered in now:
 * nothing for text, and nothing between two units nobody can convert.
 */
const powerFrom = (
  parameter: TestParameter | undefined,
  value: string | null,
  unit: string | null,
): number =>
  parameter === undefined || value === null
    ? 0
    : (powerBetween(parameter, unit, parameter.unit) ?? 0);

/** One line of the entry screen: a parameter and everything known about it. */
export interface EntrySheetRow {
  parameter: TestParameter;
  /** The units it can be switched between, its own included. Empty for most. */
  unitChoices: string[];
  options: TestParameterOption[];
  result: ResultView | null;
  referenceRange: ReferenceRange | null;
  /** This patient's last reported value, in the unit the parameter has now. */
  previous: { value: string; unit: string | null; at: Date } | null;
  /** True when a critical value's telephone call has been recorded. */
  criticalAcknowledged: boolean;
  /**
   * Why a verifier sent this value back, while it is still sitting there.
   *
   * The reason on the current version, and only while that version is a
   * withdrawal. Once the technician re-states the value a further version
   * supersedes it and this falls away on its own — which is right: the
   * note is an instruction to act on, not a label the result keeps.
   */
  returnedReason: string | null;
}

/** Everything the result-entry screen needs, in one response. */
export interface EntrySheet {
  orderItem: OrderItem;
  sample: Sample | null;
  /** When the specimen was taken — what the patient's age is computed at. */
  drawnAt: Date;
  enterable: boolean;
  /** Why not, in words a technician can act on. Null when enterable. */
  blockedReason: string | null;
  /**
   * Whether submitting hands the sheet to somebody else, or finishes it.
   *
   * `REQUIRE_RESULT_VERIFICATION`, travelling on the sheet beside
   * `blockedReason` because it is the same kind of fact — what this
   * laboratory's procedure requires of the person at this screen — and
   * because a screen that guessed would label its own primary button
   * wrongly.
   */
  requiresVerification: boolean;
  rows: EntrySheetRow[];
}

/**
 * The working set one entry or submission operates on.
 *
 * `SheetContext` is the part every discipline shares — the ordered test,
 * its specimen and the draw date — and the parameters are what makes this
 * one quantitative.
 */
interface EntryContext extends SheetContext {
  parameters: TestParameter[];
}

/**
 * Quantitative results (docs/PHASES.md Phase 11.2, docs/DATABASE.md §25,
 * §26, §26.1).
 *
 * ## Nothing numeric happens in JavaScript
 *
 * Every number this service touches is a string on the way in and a string
 * on the way out. PostgreSQL parses it into NUMERIC and PostgreSQL does the
 * arithmetic — the calculated parameters through `FormulaService`, the
 * flags through `FLAG_FROM_RANGE`, the delta through one statement with a
 * LATERAL. JavaScript's only numeric type is a double, and a laboratory
 * value rounded through one is wrong in a way nobody can see on screen
 * (docs/DATABASE.md §2).
 *
 * ## What a result inherits
 *
 * Its branch from the order, and its specimen through `sample_items` — the
 * explicit sample-to-test link. It is never told either. Deriving the
 * specimen instead from `tests.sample_type_id` would be ambiguous the
 * moment a rejected sample has a replacement, which is exactly when getting
 * it right matters.
 *
 * ## The lifecycle
 *
 * `DRAFT → SUBMITTED → UNDER_VERIFICATION → VERIFIED` (docs/PRD.md §18),
 * with `RELEASED` reached by Phase 12. `UNDER_VERIFICATION` is a claim
 * rather than a gate — `verify` accepts a sheet from either of the two
 * states before it.
 *
 * Two edges run backwards, and neither is an edit: `reject` withdraws a
 * statement and returns the sheet to the bench, and `amend` supersedes a
 * verified value with a new version carrying a reason. Nothing overwrites
 * a stated value in place, and nothing overwrites a historical version at
 * all (docs/PHASES.md §17).
 *
 * Submission and verification are separate grants because they are
 * separate jobs: a result is never verified by the person who entered it.
 */
@Injectable()
export class ResultsService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly formulas: FormulaService,
    private readonly ranges: ReferenceRangesService,
    private readonly units: UnitsService,
    private readonly lifecycle: ResultLifecycleService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * The entry screen for one ordered test.
   *
   * Reading is always allowed, even when entry is not: a technician needs
   * to see *why* a screen is closed to them, and "the specimen has not
   * arrived" is an answer, while an empty page is not.
   */
  async entrySheet(context: TenantContext, orderItemId: string): Promise<EntrySheet> {
    const entry = await this.loadContext(context, orderItemId);
    const parameterIds = entry.parameters.map((parameter) => parameter.id);

    const [results, options, ranges, previous, acknowledged, returned] = await Promise.all([
      this.repositories.for(Result, context).find({
        where: { orderItemId },
        relations: { referenceRange: true, previousResult: true },
      }),
      parameterIds.length === 0
        ? Promise.resolve([])
        : this.repositories.for(TestParameterOption, context).find({
            where: { testParameterId: In(parameterIds) },
            order: { displayOrder: "ASC", value: "ASC" },
          }),
      this.ranges.resolveForParameters(context, parameterIds, entry.order.patient, entry.drawnAt),
      this.previousValues(context, orderItemId, entry.order.patientId, entry.parameters),
      this.acknowledgedResultIds(context, orderItemId),
      this.returnedReasons(context, orderItemId),
    ]);

    const byParameter = new Map(results.map((result) => [result.testParameterId, result]));
    const drafts = await this.draftsInPresentUnits(entry, results);
    const blocked = this.lifecycle.blockedReason(entry);

    return {
      orderItem: entry.orderItem,
      sample: entry.sample,
      drawnAt: entry.drawnAt,
      enterable: blocked === null,
      blockedReason: blocked,
      requiresVerification: this.lifecycle.verificationRequired,
      rows: entry.parameters.map((parameter) => {
        const result = byParameter.get(parameter.id) ?? null;

        return {
          parameter,
          unitChoices: unitChoices(parameter),
          options: options.filter((option) => option.testParameterId === parameter.id),
          result: result === null ? null : { ...resultView(result), ...drafts.get(result.id) },
          referenceRange: ranges.get(parameter.id) ?? null,
          previous: previous.get(parameter.id) ?? null,
          criticalAcknowledged: result !== null && acknowledged.has(result.id),
          returnedReason: result === null ? null : (returned.get(result.id) ?? null),
        };
      }),
    };
  }

  /**
   * Save keyed-in values as drafts.
   *
   * A draft is working state: it may be empty, incomplete and changed as
   * often as the technician likes. What it may not be is a value that has
   * already been stated — a submitted result is superseded by a new version
   * carrying a reason (Phase 11.5), never edited in place.
   *
   * Where the request says what each value `was`, one this person did not
   * touch is left alone, so two people can fill in one panel together.
   */
  async saveDraft(
    context: TenantContext,
    orderItemId: string,
    dto: SaveResultsDto,
  ): Promise<EntrySheet> {
    await this.dataSource.transaction(async (manager) => {
      await this.lifecycle.lockSheet(manager, orderItemId);
      const entry = await this.loadContext(context, orderItemId, manager);
      this.lifecycle.assertEnterable(entry);
      await this.applyValues(manager, context, entry, dto.values);
    });

    return this.entrySheet(context, orderItemId);
  }

  /**
   * Enter one parameter in another unit from now on
   * (docs/UI_IMPLEMENTATION_PLAN.md §BM).
   *
   * It changes the test and not this sheet, so it writes no value: a draft in
   * the old unit is shown in the new one, and rewritten when it is next saved.
   */
  async changeUnit(
    context: TenantContext,
    orderItemId: string,
    dto: ChangeUnitDto,
  ): Promise<EntrySheet> {
    await this.dataSource.transaction(async (manager) => {
      const entry = await this.loadContext(context, orderItemId, manager);
      this.lifecycle.assertEnterable(entry);

      const parameter = entry.parameters.find(({ code }) => code === dto.parameter);
      if (!parameter) {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message: `This test has no parameter with the code "${dto.parameter}".`,
        });
      }

      await this.units.change(manager, context, parameter, dto.unit);
    });

    return this.entrySheet(context, orderItemId);
  }

  /**
   * Submit the test's results for verification.
   *
   * Four things happen here and they happen in one transaction, because a
   * result that is submitted but unflagged, or flagged but without a
   * version row, is a record that contradicts itself:
   *
   * 1. Values on the request are saved, so typing and submitting is one
   *    action rather than two requests with a window between them.
   * 2. **Calculated parameters are evaluated**, in PostgreSQL, by
   *    `FormulaService` — the only thing in this system that evaluates a
   *    formula. They are computed here rather than at entry because a
   *    formula is a statement about the finished test, and half-entered
   *    inputs would produce a number that quietly stops being true.
   * 3. **Flags are computed in SQL** against the range that applied to this
   *    patient on the day the specimen was taken, and that range is pinned
   *    onto the row so a reprint years later shows the same interpretation.
   * 4. **A delta check** records the patient's previous value for each
   *    parameter and how far this one moved. It is a flag for a human,
   *    never a refusal.
   *
   * A parameter left blank is left as a draft rather than submitted empty:
   * laboratories do report partial panels, and a blank line that had
   * travelled through verification would be indistinguishable from a
   * measured zero. It can be submitted later, and what was submitted before
   * it stays as it was.
   */
  async submit(
    context: TenantContext,
    orderItemId: string,
    dto: SubmitResultsDto,
  ): Promise<EntrySheet> {
    await this.dataSource.transaction(async (manager) => {
      await this.lifecycle.lockSheet(manager, orderItemId);
      const entry = await this.loadContext(context, orderItemId, manager, true);
      this.lifecycle.assertEnterable(entry);

      if (dto.values && dto.values.length > 0) {
        await this.applyValues(manager, context, entry, dto.values, true);
      }

      const restated = await this.evaluateCalculated(manager, context, entry);

      const results = this.repositories.inTransaction(Result, context, manager);
      const rows = await this.sheetRows(manager, context, entry);
      const stated = rows.filter(
        (row) => row.status === "DRAFT" && (row.valueNumeric !== null || row.valueText !== null),
      );

      if (stated.length === 0) {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message:
            "Nothing has been entered against this test. Enter at least one value before submitting.",
        });
      }

      const applicable = await this.ranges.resolveForParameters(
        context,
        stated.map((row) => row.testParameterId),
        entry.order.patient,
        entry.drawnAt,
        manager,
      );
      const byId = new Map(entry.parameters.map((parameter) => [parameter.id, parameter]));

      for (const row of stated) {
        // Conditional on the status the caller was shown, so two
        // technicians submitting the same test at once cannot both succeed
        // — the same protection sample transitions use.
        const updated = await results.update(
          { id: row.id, status: "DRAFT" },
          {
            status: "SUBMITTED" as const,
            unit: byId.get(row.testParameterId)?.unit ?? null,
            referenceRangeId: applicable.get(row.testParameterId)?.id ?? null,
            enteredBy: context.userId,
          },
        );

        if (updated.affected === 0) {
          throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message:
              "These results have been changed by someone else since you loaded them. " +
              "Reload and try again.",
          });
        }
      }

      await this.pinRanges(manager, context, entry, restated);
      const submittedIds = [...stated.map((row) => row.id), ...restated];
      await this.assignFlags(manager, context, submittedIds);
      await this.checkDelta(manager, context, entry, submittedIds);
      await this.lifecycle.recordStatement(manager, context, entry, submittedIds);
    });

    return this.entrySheet(context, orderItemId);
  }

  /**
   * The three lifecycle transitions, answered with this discipline's sheet.
   *
   * The rules are `ResultLifecycleService`'s and are identical for a
   * culture and a histopathology report; what differs is only what comes
   * back, because a quantitative screen renders parameter rows and the
   * others do not. So the logic is shared and the response is not.
   */
  async review(context: TenantContext, orderItemId: string): Promise<EntrySheet> {
    await this.lifecycle.review(context, orderItemId);
    return this.entrySheet(context, orderItemId);
  }

  async verify(context: TenantContext, orderItemId: string): Promise<EntrySheet> {
    await this.lifecycle.verify(context, orderItemId);
    return this.entrySheet(context, orderItemId);
  }

  async reject(
    context: TenantContext,
    orderItemId: string,
    dto: RejectResultsDto,
  ): Promise<EntrySheet> {
    await this.lifecycle.reject(context, orderItemId, dto.reason);
    return this.entrySheet(context, orderItemId);
  }

  /**
   * Amend a verified result (docs/PHASES.md Phase 11.5).
   *
   * **Never an update in place.** A new `result_versions` row carrying a
   * reason, and the previous one left exactly as it read — a released
   * report has to stay reproducible, and an amendment that overwrote its
   * own history would make the document and the record disagree.
   *
   * The amended values land in `SUBMITTED`, not back in `VERIFIED`: a
   * corrected number is a stated value like any other and needs the same
   * second pair of eyes. `entered_by` becomes the person who amended, so
   * the different-person rule re-applies to the correction rather than to
   * the original — and `verified_by` is cleared, because the previous
   * verifier never saw this number.
   *
   * ## What it drags with it
   *
   * A calculated parameter derived from an amended input is itself wrong
   * until it is recomputed, so it is restated alongside — with the same
   * reason and its own new version. One whose value does not actually move
   * is left alone rather than being restated for nothing; PostgreSQL
   * decides that, over NUMERIC, because `1.75` and `1.7500` are the same
   * measurement and different strings.
   *
   * ## What it does not do
   *
   * Reopen the order. `ORDER_STATUSES` calls `COMPLETED` terminal — "the
   * honest action is a new order" — and an amendment is not a new order.
   * The work was done; what changed is what one of its results says, and
   * the result's own version history is where that is recorded.
   */
  async amend(
    context: TenantContext,
    orderItemId: string,
    dto: AmendResultsDto,
  ): Promise<EntrySheet> {
    await this.dataSource.transaction(async (manager) => {
      const entry = await this.loadContext(context, orderItemId, manager, true);
      this.lifecycle.assertAmendable(entry);

      const results = this.repositories.inTransaction(Result, context, manager);
      const byParameter = new Map(entry.parameters.map((parameter) => [parameter.id, parameter]));
      const stored = new Map(
        (await results.find({ where: { orderItemId } })).map((row) => [row.testParameterId, row]),
      );
      const options = await this.repositories
        .inTransaction(TestParameterOption, context, manager)
        .find({ where: { testParameterId: In([...byParameter.keys()]) } });

      const amended: string[] = [];

      for (const entered of dto.values) {
        const parameter = byParameter.get(entered.testParameterId);

        if (!parameter) {
          throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message: "A value was given for a parameter that does not belong to this test.",
          });
        }

        if (parameter.isCalculated) {
          throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message:
              `${parameter.name} is calculated from the other parameters of this test. ` +
              "Amend the values it is derived from and it will follow.",
          });
        }

        const row = stored.get(parameter.id);

        if (row === undefined || !AMENDABLE.includes(row.status)) {
          throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message:
              `${parameter.name} has not been verified, so there is nothing to amend. ` +
              "Save it as a draft and submit it in the usual way.",
          });
        }

        if (entered.value === null || entered.value === undefined) {
          throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message:
              `An amendment states a corrected value for ${parameter.name}; it cannot blank one. ` +
              "Ask a verifier to send the test back if the result should not have been reported.",
          });
        }

        this.assertTypedInPresentUnit(parameter, entered);

        await results.update(
          { id: row.id, status: row.status },
          {
            ...this.valueColumns(
              parameter,
              entered.value,
              options.filter((option) => option.testParameterId === parameter.id),
            ),
            unit: parameter.unit,
            status: "SUBMITTED" as const,
            enteredBy: context.userId,
            verifiedBy: null,
            verifiedAt: null,
          },
        );

        amended.push(row.id);
      }

      const derived = await this.evaluateCalculated(manager, context, entry, true);
      const affected = [...amended, ...derived];

      await this.pinRanges(manager, context, entry, affected);
      await this.assignFlags(manager, context, affected);
      await this.checkDelta(manager, context, entry, affected);
      await this.lifecycle.recordStatement(manager, context, entry, affected, dto.reason);
    });

    return this.entrySheet(context, orderItemId);
  }

  /** One result, with its history and any critical-value calls made about it. */
  async findOne(context: TenantContext, id: string): Promise<ResultDetailView> {
    const result = await this.repositories.for(Result, context).findByIdOrFail(id, {
      relations: { referenceRange: true, testParameter: true, previousResult: true, sample: true },
    });

    this.repositories.assertBranchAuthorized(context, result.branchId);

    const [versions, acknowledgements] = await Promise.all([
      this.repositories
        .for(ResultVersion, context)
        .find({ where: { resultId: id }, order: { versionNumber: "DESC" } }),
      this.repositories
        .for(CriticalValueAcknowledgement, context)
        .find({ where: { resultId: id }, order: { notifiedAt: "DESC" } }),
    ]);

    return {
      result: resultView(result),
      versions: versions.map(resultVersionView),
      acknowledgements,
    };
  }

  /**
   * Every result belonging to one order.
   *
   * What the order and sample screens use to say which tests have been
   * reported without asking per line.
   */
  async listForOrder(context: TenantContext, orderId: string): Promise<ResultView[]> {
    // Reading the order first turns another laboratory's id into a 404
    // rather than an empty list, which would read as "no results yet".
    const order = await this.repositories.for(Order, context).findByIdOrFail(orderId);
    this.repositories.assertBranchAuthorized(context, order.branchId);

    const rows = await this.repositories
      .for(Result, context)
      .createQueryBuilder("result")
      .innerJoin("result.orderItem", "orderItem")
      .leftJoinAndSelect("result.testParameter", "parameter")
      .leftJoinAndSelect("result.referenceRange", "range")
      .andWhere("orderItem.orderId = :orderId", { orderId })
      .orderBy("parameter.displayOrder", "ASC")
      .addOrderBy("parameter.name", "ASC")
      .getMany();

    return rows.map(resultView);
  }

  /**
   * Record that a critical value was telephoned through
   * (docs/PHASES.md Phase 11.2).
   *
   * A value outside the critical bounds is not merely flagged: somebody has
   * to tell a clinician, and the laboratory has to be able to show
   * afterwards that they did. Phase 12.2 refuses to release a report
   * carrying a critical value with no acknowledgement against its current
   * version.
   *
   * Appended, never edited. A correction is a further acknowledgement.
   */
  async acknowledgeCritical(
    context: TenantContext,
    resultId: string,
    dto: AcknowledgeCriticalValueDto,
  ): Promise<CriticalValueAcknowledgement[]> {
    const result = await this.repositories.for(Result, context).findByIdOrFail(resultId);
    this.repositories.assertBranchAuthorized(context, result.branchId);

    if (result.flag === null || !CRITICAL_FLAGS.includes(result.flag)) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "This result is not a critical value, so there is nothing to acknowledge.",
      });
    }

    if (result.status === "DRAFT") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "This result is still a draft. Submit it before recording who was told about it.",
      });
    }

    await this.repositories.for(CriticalValueAcknowledgement, context).save({
      resultId: result.id,
      // Pinned to the version the call was made about: amending a critical
      // result must ask for the call to be made again rather than inherit
      // an answer given about a different number.
      resultVersion: result.version,
      notifiedPerson: dto.notifiedPerson,
      notifiedAt: dto.notifiedAt ? new Date(dto.notifiedAt) : new Date(),
      readBack: dto.readBack,
      notifiedBy: context.userId,
    });

    return this.repositories
      .for(CriticalValueAcknowledgement, context)
      .find({ where: { resultId }, order: { notifiedAt: "DESC" } });
  }

  // ------------------------------------------------------------- internals

  /**
   * The ordered test, its parameters, and the specimen they were measured
   * on.
   *
   * Everything but the parameters comes from `ResultLifecycleService`,
   * which resolves the specimen through `sample_items` and refuses a test
   * that reports in another discipline — the same load every result screen
   * does, written once.
   *
   * `stating` holds the parameters as they are until the transaction ends.
   * What is stated is flagged against a range, and a unit changed between
   * reading one and reading the other would flag a value in one unit against a
   * range in the other (`UnitsService.change`).
   */
  private async loadContext(
    context: TenantContext,
    orderItemId: string,
    manager?: EntityManager,
    stating = false,
  ): Promise<EntryContext> {
    const sheet = await this.lifecycle.loadSheet(context, orderItemId, "QUANTITATIVE", manager);

    const parameters = await (
      manager
        ? this.repositories.inTransaction(TestParameter, context, manager)
        : this.repositories.for(TestParameter, context)
    ).find({
      where: { testId: sheet.orderItem.test?.id },
      order: { displayOrder: "ASC", name: "ASC", id: "ASC" },
      ...(stating ? { lock: { mode: "pessimistic_read" as const } } : {}),
    });

    return { ...sheet, parameters };
  }

  /**
   * The drafts whose unit has changed since they were saved, in the unit they
   * are entered in now. A stated value is never among them: it stays as it was
   * stated.
   */
  private async draftsInPresentUnits(
    entry: EntryContext,
    rows: readonly Result[],
    manager?: EntityManager,
  ): Promise<Map<string, { value: string | null; unit: string | null }>> {
    const byId = new Map(entry.parameters.map((parameter) => [parameter.id, parameter]));
    const drafts = rows.filter(
      (row) =>
        row.status === "DRAFT" &&
        powerFrom(byId.get(row.testParameterId), row.valueNumeric, row.unit) !== 0,
    );
    const values = await this.units.convert(
      drafts.map((row) => ({
        value: row.valueNumeric,
        power: powerFrom(byId.get(row.testParameterId), row.valueNumeric, row.unit),
      })),
      { manager },
    );

    return new Map(
      drafts.map((row, index) => [
        row.id,
        { value: values[index] ?? null, unit: byId.get(row.testParameterId)?.unit ?? null },
      ]),
    );
  }

  /** What is stored against this test, its drafts rewritten in the present units. */
  private async sheetRows(
    manager: EntityManager,
    context: TenantContext,
    entry: EntryContext,
  ): Promise<Result[]> {
    const results = this.repositories.inTransaction(Result, context, manager);
    const rows = await results.find({ where: { orderItemId: entry.orderItem.id } });
    const drafts = await this.draftsInPresentUnits(entry, rows, manager);

    for (const row of rows) {
      const draft = drafts.get(row.id);
      if (!draft) continue;
      await results.update(
        { id: row.id, status: "DRAFT" },
        { valueNumeric: draft.value, unit: draft.unit },
      );
      row.valueNumeric = draft.value;
      row.unit = draft.unit;
    }

    return rows;
  }

  /**
   * Refuse a number typed beside another unit than the one it would be saved in.
   *
   * The unit is the laboratory's, not the sheet's, so it can change under a
   * sheet somebody else has open: 45 typed for % would be stored as 45 L/L.
   */
  private assertTypedInPresentUnit(parameter: TestParameter, entered: ResultValueDto): void {
    if (entered.unit === undefined || entered.unit === parameter.unit) return;
    if (powerBetween(parameter, entered.unit, parameter.unit) === 0) return;

    throw staleSheet(
      `${parameter.name} is now entered in ${parameter.unit ?? "no unit"}` +
        `${entered.unit === null ? "" : `, not ${entered.unit}`}. Nothing was saved.`,
    );
  }

  /**
   * Pin the reference range each restated value was interpreted against.
   *
   * Resolved afresh rather than carried over from the superseded version:
   * the range is chosen for this patient's sex and age **on the draw
   * date**, and a corrected value is interpreted against the same rules
   * the original was. It resolves to the same row in the ordinary case,
   * and the point of asking again is the case where it does not — a range
   * superseded since, whose replacement is not in force on that date, must
   * not silently start applying.
   */
  private async pinRanges(
    manager: EntityManager,
    context: TenantContext,
    entry: EntryContext,
    resultIds: readonly string[],
  ): Promise<void> {
    if (resultIds.length === 0) return;

    const results = this.repositories.inTransaction(Result, context, manager);
    const rows = await results.find({ where: { id: In([...resultIds]) } });

    const applicable = await this.ranges.resolveForParameters(
      context,
      rows.map((row) => row.testParameterId),
      entry.order.patient,
      entry.drawnAt,
      manager,
    );

    for (const row of rows) {
      await results.update(
        { id: row.id },
        { referenceRangeId: applicable.get(row.testParameterId)?.id ?? null },
      );
    }
  }

  /**
   * Write keyed-in values onto their result rows, creating rows as needed.
   *
   * Every value is validated against its parameter's `data_type` first: a
   * numeric parameter takes a number, an option parameter one of its own
   * options, and a calculated parameter takes nothing at all, because it is
   * derived rather than measured.
   *
   * `stating` is a submission. It may sign the whole sheet, so there even a
   * value this person left alone has to be the one they were looking at.
   */
  private async applyValues(
    manager: EntityManager,
    context: TenantContext,
    entry: EntryContext,
    values: readonly ResultValueDto[],
    stating = false,
  ): Promise<void> {
    const byId = new Map(entry.parameters.map((parameter) => [parameter.id, parameter]));
    const results = this.repositories.inTransaction(Result, context, manager);
    const existing = await this.sheetRows(manager, context, entry);
    const rows = new Map(existing.map((row) => [row.testParameterId, row]));

    const options = await this.repositories
      .inTransaction(TestParameterOption, context, manager)
      .find({ where: { testParameterId: In([...byId.keys()]) } });

    for (const entered of values) {
      const parameter = byId.get(entered.testParameterId);

      if (!parameter) {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message: "A value was given for a parameter that does not belong to this test.",
        });
      }

      if (parameter.isCalculated) {
        throw new BadRequestException({
          code: ApiErrorCode.VALIDATION_FAILED,
          message: `${parameter.name} is calculated from the other parameters of this test and cannot be keyed in.`,
        });
      }

      const columns = this.valueColumns(
        parameter,
        entered.value ?? null,
        options.filter((option) => option.testParameterId === parameter.id),
      );

      const row = rows.get(parameter.id);
      if (entered.was !== undefined) {
        const stored = row?.valueNumeric ?? row?.valueText ?? null;
        const sent = columns.valueNumeric ?? columns.valueText;
        const same = (left: string | null, right: string | null) =>
          sameValue(left, right, parameter.dataType);

        if (!stating && same(sent, entered.was)) continue;
        if (sent !== null) this.assertTypedInPresentUnit(parameter, entered);
        if (!same(stored, entered.was) && !same(stored, sent)) {
          throw staleSheet(
            `Somebody else has ${stored === null ? "cleared" : "changed"} ${parameter.name}` +
              `${stored === null ? "" : ` to ${stored}`} since you opened this sheet. ` +
              "Nothing was saved.",
          );
        }
      } else if (columns.valueNumeric !== null) {
        this.assertTypedInPresentUnit(parameter, entered);
      }

      await this.writeValue(results, entry, row, parameter, columns);
    }
  }

  /**
   * Evaluate the test's calculated parameters, in PostgreSQL, over NUMERIC.
   *
   * Repeated until nothing changes rather than in one pass: a calculated
   * parameter may be computed from another one, and the order the
   * parameters happen to be listed in says nothing about which depends on
   * which. `FormulaService` has already refused any cycle, so the walk
   * terminates — at worst after as many passes as there are calculated
   * parameters.
   *
   * A formula whose inputs are missing yields no value, and the parameter
   * is left blank rather than submitted as something computed from
   * nothing.
   *
   * ## A value already stated
   *
   * A panel can be submitted in two parts, and what was worked out from the
   * first has been stated by the second. It stands: nothing it was worked out
   * from can be typed over, so there is nothing new to say, and a formula edited
   * in between must not change a signed figure. The exception is one whose
   * inputs were sent back to the bench without it and are being stated again.
   * That one is restated, as an amendment would.
   *
   * ## `restate`
   *
   * Set by an amendment, whose inputs are already verified. A calculated
   * parameter derived from a corrected value is itself wrong until it is
   * recomputed, so it is restated as a new version of its own rather than
   * left standing — but only if the number actually moved. Whether it
   * moved is decided by PostgreSQL over NUMERIC: `1.75` and `1.7500` are
   * one measurement and two strings, and `FormulaService` answers in full
   * precision while the column holds four decimal places.
   *
   * Returns the ids it restated, which is empty for a first submission.
   */
  private async evaluateCalculated(
    manager: EntityManager,
    context: TenantContext,
    entry: EntryContext,
    restate = false,
  ): Promise<string[]> {
    const calculated = entry.parameters.filter(
      (parameter) => parameter.isCalculated && parameter.formula !== null,
    );
    if (calculated.length === 0) return [];

    const results = this.repositories.inTransaction(Result, context, manager);
    const rows = new Map(
      (await this.sheetRows(manager, context, entry)).map((row) => [row.testParameterId, row]),
    );

    // A formula reads every value in the unit its parameter has now. A value
    // stated before the unit changed keeps the one it was stated in, so it is
    // converted for the sum and nowhere else.
    const inputs = await this.units.convert(
      entry.parameters.map((parameter) => {
        const row = rows.get(parameter.id);
        const value = row?.valueNumeric ?? null;
        return { value, power: powerFrom(parameter, value, row?.unit ?? null) };
      }),
      { whole: true, manager },
    );
    const measured: Record<string, string | null> = {};
    entry.parameters.forEach((parameter, index) => {
      measured[parameter.code] = inputs[index] ?? null;
    });

    for (let pass = 0; pass < calculated.length; pass += 1) {
      let changed = false;

      for (const parameter of calculated) {
        const computed = await this.formulas.evaluate(
          parameter.formula as string,
          measured,
          manager,
        );

        if (computed !== measured[parameter.code]) {
          measured[parameter.code] = computed;
          changed = true;
        }
      }

      if (!changed) break;
    }

    const byCode = new Map(entry.parameters.map((parameter) => [parameter.code, parameter]));
    /** Whether anything it is worked out from was stated once and has been sent back. */
    const cameBack = (parameter: TestParameter): boolean =>
      this.formulas.parse(parameter.formula as string).references.some((code) => {
        const input = byCode.get(code);
        if (input === undefined) return false;
        if (input.isCalculated && input.formula !== null) return cameBack(input);
        const row = rows.get(input.id);
        // Sending a value back writes a version of its own.
        return row?.status === "DRAFT" && row.version > 1;
      });

    const restated: string[] = [];

    for (const parameter of calculated) {
      const computed = measured[parameter.code] ?? null;
      const existing = rows.get(parameter.id);

      if (!restate && existing !== undefined && existing.status !== "DRAFT") {
        if (!cameBack(parameter)) continue;
      } else if (!restate) {
        await this.writeValue(results, entry, existing, parameter, {
          valueNumeric: computed,
          valueText: null,
        });
        continue;
      }

      // A stated calculated value whose inputs no longer produce a number
      // is left standing rather than blanked: `ck_results_submitted_has_value`
      // refuses a submitted row with no value, and silently withdrawing a
      // reported figure is not something an amendment should do on its own.
      if (existing === undefined || computed === null) continue;
      if (await this.restateCalculated(manager, context, existing, parameter, computed)) {
        restated.push(existing.id);
      }
    }

    return restated;
  }

  /**
   * Write a recomputed calculated value over a stated one, and say whether
   * it actually changed.
   *
   * The comparison is `IS DISTINCT FROM` against the column's own type, so
   * PostgreSQL decides whether the measurement moved, and in the unit the
   * stored value was stated in: 33 g/dL and 330 g/L are one measurement. Raw
   * SQL because the predicate has no query-builder form; the tenant is still
   * named explicitly, as it is in every other statement this service issues by
   * hand. Read back through `WITH`, because TypeORM answers a bare
   * `UPDATE … RETURNING` with the rows *and* a count, which is never empty.
   */
  private async restateCalculated(
    manager: EntityManager,
    context: TenantContext,
    result: Result,
    parameter: TestParameter,
    value: string,
  ): Promise<boolean> {
    const rows = await manager.query<{ id: string }[]>(
      `
        WITH restated AS (
          UPDATE "results"
             SET "value_numeric" = CAST($1 AS numeric(14,4)),
                 "unit"          = $5,
                 "status"        = 'SUBMITTED',
                 "entered_by"    = $2,
                 "verified_by"   = NULL,
                 "verified_at"   = NULL,
                 "updated_at"    = now()
           WHERE "id" = $3
             AND "tenant_id" = $4
             AND "value_numeric" IS DISTINCT FROM
                 ROUND(CAST($1 AS numeric) / CAST($6 AS numeric), 4)
          RETURNING "id"
        )
        SELECT "id" FROM restated
      `,
      [
        value,
        context.userId,
        result.id,
        context.tenantId,
        parameter.unit,
        powerOfTen(powerFrom(parameter, result.valueNumeric, result.unit)),
      ],
    );

    return rows.length > 0;
  }

  /** Create or update one parameter's row, refusing to edit a stated value. */
  private async writeValue(
    results: TenantScopedRepository<Result>,
    entry: EntryContext,
    existing: Result | undefined,
    parameter: TestParameter,
    columns: { valueNumeric: string | null; valueText: string | null },
  ): Promise<void> {
    if (existing && existing.status !== "DRAFT") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: `${parameter.name} has already been submitted and can no longer be edited.`,
      });
    }

    if (existing) {
      await results.update(
        { id: existing.id, status: "DRAFT" },
        { ...columns, unit: parameter.unit },
      );
      existing.valueNumeric = columns.valueNumeric;
      existing.valueText = columns.valueText;
      existing.unit = parameter.unit;
      return;
    }

    await results.save({
      branchId: entry.order.branchId,
      orderItemId: entry.orderItem.id,
      testParameterId: parameter.id,
      sampleId: entry.sample?.id ?? null,
      ...columns,
      unit: parameter.unit,
      status: "DRAFT" as const,
    });
  }

  /**
   * Which column a value belongs in, and whether it is one the parameter
   * can hold at all.
   *
   * The check happens here rather than at the database because the database
   * would answer with a constraint name, and the person reading the answer
   * is holding a sample and a keyboard.
   */
  private valueColumns(
    parameter: TestParameter,
    raw: string | null,
    options: readonly TestParameterOption[],
  ): { valueNumeric: string | null; valueText: string | null } {
    if (raw === null) return { valueNumeric: null, valueText: null };

    switch (parameter.dataType) {
      case "NUMERIC": {
        if (!NUMERIC_VALUE.test(raw)) {
          throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message: `"${raw}" is not a value ${parameter.name} can take. Enter a number with at most four decimal places.`,
          });
        }
        return { valueNumeric: raw, valueText: null };
      }

      case "BOOLEAN": {
        const normalised = raw.toLowerCase();
        if (normalised !== "true" && normalised !== "false") {
          throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message: `${parameter.name} is recorded as true or false.`,
          });
        }
        return { valueNumeric: null, valueText: normalised };
      }

      case "OPTION": {
        if (!options.some((option) => option.value === raw)) {
          const allowed = options.map((option) => option.value).join(", ");
          throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message:
              allowed === ""
                ? `${parameter.name} has no options configured, so there is nothing to choose from.`
                : `"${raw}" is not one of ${parameter.name}'s options: ${allowed}.`,
          });
        }
        return { valueNumeric: null, valueText: raw };
      }

      case "TEXT":
      default:
        return { valueNumeric: null, valueText: raw };
    }
  }

  /**
   * Assign every submitted row its flag, in SQL.
   *
   * Critical outranks high and low: a value past `critical_high` is also
   * past `high_value`, and reporting it as merely high would lose the only
   * part that needs acting on tonight.
   *
   * A row with no range resolves to NULL rather than `NORMAL` — "nothing to
   * compare against" and "within the reference range" are different
   * statements and a report must not turn the first into the second.
   */
  private async assignFlags(
    manager: EntityManager,
    context: TenantContext,
    resultIds: readonly string[],
  ): Promise<void> {
    if (resultIds.length === 0) return;

    await manager.query(
      `
        UPDATE "results" r
        SET "flag" = ${FLAG_FROM_RANGE}
        WHERE r."tenant_id" = $1 AND r."id" = ANY(CAST($2 AS uuid[]))
      `,
      [context.tenantId, [...resultIds]],
    );
  }

  /**
   * The delta check (docs/PHASES.md Phase 11.2).
   *
   * Finds the patient's most recent earlier value for the same parameter
   * and records how far this one moved from it. "Earlier" is measured by
   * when the **specimen was taken**, not when the row happened to be
   * written: results are entered days after collection and out of order,
   * and a delta computed against the wrong direction of travel is worse
   * than none.
   *
   * A previous value of zero yields no percentage rather than an error —
   * the same treatment `FormulaService` gives a zero denominator.
   *
   * It is **a flag for a human to look at, never a refusal**. A doubled
   * creatinine is exactly the result a laboratory must report.
   *
   * An earlier value in another unit is brought to this one's first, which
   * almost never happens and so is a second statement rather than part of the
   * first: 45 % and 0.45 L/L have not moved at all.
   */
  private async checkDelta(
    manager: EntityManager,
    context: TenantContext,
    entry: EntryContext,
    resultIds: readonly string[],
  ): Promise<void> {
    if (resultIds.length === 0) return;

    const [compared] = await manager.query<
      [{ id: string; parameter_id: string; previous_unit: string | null }[], number]
    >(
      `
        WITH target AS (
          SELECT t."id",
                 t."test_parameter_id",
                 t."value_numeric",
                 o."patient_id",
                 COALESCE(ts."collected_at", t."created_at") AS drawn_at
          FROM "results" t
          JOIN "order_items" oi
            ON oi."id" = t."order_item_id" AND oi."tenant_id" = t."tenant_id"
          JOIN "orders" o
            ON o."id" = oi."order_id" AND o."tenant_id" = oi."tenant_id"
          LEFT JOIN "samples" ts
            ON ts."id" = t."sample_id" AND ts."tenant_id" = t."tenant_id"
          WHERE t."tenant_id" = $1
            AND t."id" = ANY(CAST($2 AS uuid[]))
            AND t."value_numeric" IS NOT NULL
        ),
        matched AS (
          SELECT tg."id"            AS target_id,
                 tg."value_numeric" AS current_value,
                 p."id"             AS previous_id,
                 p."value_numeric"  AS previous_value,
                 p."unit"           AS previous_unit
          FROM target tg
          LEFT JOIN LATERAL (
            SELECT pr."id", pr."value_numeric", pr."unit"
            FROM "results" pr
            JOIN "order_items" poi
              ON poi."id" = pr."order_item_id" AND poi."tenant_id" = pr."tenant_id"
            JOIN "orders" po
              ON po."id" = poi."order_id" AND po."tenant_id" = poi."tenant_id"
            LEFT JOIN "samples" ps
              ON ps."id" = pr."sample_id" AND ps."tenant_id" = pr."tenant_id"
            WHERE pr."tenant_id" = $1
              AND pr."test_parameter_id" = tg."test_parameter_id"
              AND pr."id" <> tg."id"
              AND po."patient_id" = tg."patient_id"
              AND pr."value_numeric" IS NOT NULL
              AND pr."status" <> 'DRAFT'
              AND COALESCE(ps."collected_at", pr."created_at") < tg."drawn_at"
            ORDER BY COALESCE(ps."collected_at", pr."created_at") DESC
            LIMIT 1
          ) p ON TRUE
        )
        UPDATE "results" r
        SET "previous_result_id" = m."previous_id",
            "delta_percent" = CASE
              WHEN m."previous_value" IS NULL OR m."previous_value" = 0 THEN NULL
              ELSE ROUND(
                ((m."current_value" - m."previous_value") / abs(m."previous_value")) * 100, 2
              )
            END
        FROM matched m
        WHERE r."id" = m."target_id" AND r."tenant_id" = $1
        RETURNING r."id", r."test_parameter_id" AS parameter_id, m."previous_unit" AS previous_unit
      `,
      [context.tenantId, [...resultIds]],
    );

    const byId = new Map(entry.parameters.map((parameter) => [parameter.id, parameter]));
    const apart = compared.flatMap((row) => {
      const parameter = byId.get(row.parameter_id);
      const power = parameter ? powerBetween(parameter, row.previous_unit, parameter.unit) : null;
      return power === null || power === 0 ? [] : [{ id: row.id, factor: powerOfTen(power) }];
    });
    if (apart.length === 0) return;

    await manager.query(
      `
        UPDATE "results" r
        SET "delta_percent" = ROUND(
              ((r."value_numeric" - p."value_numeric" * CAST(x."factor" AS numeric))
                / NULLIF(abs(p."value_numeric" * CAST(x."factor" AS numeric)), 0)) * 100, 2
            )
        FROM unnest(CAST($2 AS uuid[]), CAST($3 AS text[])) AS x("id", "factor"), "results" p
        WHERE r."id" = x."id" AND r."tenant_id" = $1
          AND p."id" = r."previous_result_id" AND p."tenant_id" = $1
      `,
      [context.tenantId, apart.map(({ id }) => id), apart.map(({ factor }) => factor)],
    );
  }

  /** This patient's last reported value for each of these parameters. */
  private async previousValues(
    context: TenantContext,
    orderItemId: string,
    patientId: string,
    parameters: readonly TestParameter[],
  ): Promise<Map<string, { value: string; unit: string | null; at: Date }>> {
    if (parameters.length === 0) return new Map();

    const rows = await this.dataSource.manager.query<
      {
        parameter_id: string;
        value_numeric: string | null;
        value_text: string | null;
        unit: string | null;
        drawn_at: Date;
      }[]
    >(
      `
        SELECT DISTINCT ON (r."test_parameter_id")
               r."test_parameter_id"                        AS parameter_id,
               r."value_numeric"                            AS value_numeric,
               r."value_text"                               AS value_text,
               r."unit"                                     AS unit,
               COALESCE(s."collected_at", r."created_at")    AS drawn_at
        FROM "results" r
        JOIN "order_items" oi
          ON oi."id" = r."order_item_id" AND oi."tenant_id" = r."tenant_id"
        JOIN "orders" o
          ON o."id" = oi."order_id" AND o."tenant_id" = oi."tenant_id"
        LEFT JOIN "samples" s
          ON s."id" = r."sample_id" AND s."tenant_id" = r."tenant_id"
        WHERE r."tenant_id" = $1
          AND r."test_parameter_id" = ANY(CAST($2 AS uuid[]))
          AND o."patient_id" = $3
          AND r."order_item_id" <> $4
          AND r."status" <> 'DRAFT'
        ORDER BY r."test_parameter_id", COALESCE(s."collected_at", r."created_at") DESC
      `,
      [context.tenantId, parameters.map((parameter) => parameter.id), patientId, orderItemId],
    );

    const byId = new Map(parameters.map((parameter) => [parameter.id, parameter]));
    const powers = rows.map((row) =>
      powerFrom(byId.get(row.parameter_id), row.value_numeric, row.unit),
    );
    const numbers = await this.units.convert(
      rows.map((row, index) => ({ value: row.value_numeric, power: powers[index] ?? 0 })),
    );
    const previous = new Map<string, { value: string; unit: string | null; at: Date }>();

    rows.forEach((row, index) => {
      const value = numbers[index] ?? row.value_text;
      if (value === null) return;

      const unit = powers[index] ? (byId.get(row.parameter_id)?.unit ?? null) : row.unit;
      previous.set(row.parameter_id, { value, unit, at: row.drawn_at });
    });

    return previous;
  }

  /**
   * Why each result on this test was last sent back, where it still stands.
   *
   * Matched on `version_number = results.version`, so only a **current**
   * withdrawal is reported. A result that has since been re-stated has a
   * later version and drops out of this map by itself.
   */
  private async returnedReasons(
    context: TenantContext,
    orderItemId: string,
  ): Promise<Map<string, string>> {
    const rows = await this.dataSource.manager.query<{ result_id: string; reason: string }[]>(
      `
        SELECT rv."result_id" AS result_id, rv."reason" AS reason
        FROM "result_versions" rv
        JOIN "results" r ON r."id" = rv."result_id" AND r."tenant_id" = rv."tenant_id"
        WHERE r."tenant_id" = $1
          AND r."order_item_id" = $2
          AND rv."version_number" = r."version"
          AND rv."status" = 'DRAFT'
          AND rv."reason" IS NOT NULL
      `,
      [context.tenantId, orderItemId],
    );

    return new Map(rows.map((row) => [row.result_id, row.reason]));
  }

  /** Results on this test whose current value has had its call recorded. */
  private async acknowledgedResultIds(
    context: TenantContext,
    orderItemId: string,
  ): Promise<Set<string>> {
    const rows = await this.repositories
      .for(CriticalValueAcknowledgement, context)
      .createQueryBuilder("ack")
      .innerJoin("ack.result", "result")
      .andWhere("result.orderItemId = :orderItemId", { orderItemId })
      // The acknowledgement has to be about the value that stands now, not
      // about whatever it said before it was amended.
      .andWhere("ack.resultVersion = result.version")
      .select("ack.resultId", "result_id")
      .getRawMany<{ result_id: string }>();

    return new Set(rows.map((row) => row.result_id));
  }
}
