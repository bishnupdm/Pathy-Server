import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource, In } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/env.validation.js";
import type { ResultStatus, ResultType } from "../database/entities/status.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { Order } from "../orders/entities/order.entity.js";
import { SampleItem } from "../samples/entities/sample-item.entity.js";
import { Sample } from "../samples/entities/sample.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";

/**
 * Every write here is wrapped in a `WITH … SELECT` rather than left as a
 * bare `UPDATE … RETURNING`.
 *
 * TypeORM decides what `query()` hands back from the statement's leading
 * keyword, and an `UPDATE` gives back an affected-row count where a
 * `SELECT` gives back rows. These statements need the ids they touched —
 * to write version rows against, and to tell "nothing matched" from
 * "somebody else got there first" — so they are phrased as selects over a
 * writing CTE, which is unambiguous in both systems.
 */

/** Statuses a verifier may act on. `UNDER_VERIFICATION` is a claim, not a gate. */
const AWAITING_VERIFICATION: readonly ResultStatus[] = ["SUBMITTED", "UNDER_VERIFICATION"];

/** Statuses an amendment may supersede. */
export const AMENDABLE: readonly ResultStatus[] = ["VERIFIED", "RELEASED"];

/**
 * Where each discipline keeps its results.
 *
 * Three tables, because §17 says three result shapes and a quantitative
 * value, a susceptibility grid and a histopathology narrative are not the
 * same record. One set of statuses, because §17 also says one lifecycle —
 * and this table is what lets that lifecycle be written once instead of
 * three times.
 *
 * Every name here is a constant in this file. Nothing a caller sends ever
 * reaches a table or column name.
 */
interface DisciplineTables {
  readonly table: string;
  readonly versionTable: string;
  readonly versionKey: string;
  /** What to call the sheet in a message a technician reads. */
  readonly noun: string;
}

const DISCIPLINES: Record<ResultType, DisciplineTables> = {
  QUANTITATIVE: {
    table: "results",
    versionTable: "result_versions",
    versionKey: "result_id",
    noun: "these results",
  },
  MICROBIOLOGY: {
    table: "micro_results",
    versionTable: "micro_result_versions",
    versionKey: "micro_result_id",
    noun: "this culture",
  },
  NARRATIVE: {
    table: "narrative_results",
    versionTable: "narrative_result_versions",
    versionKey: "narrative_result_id",
    noun: "this report",
  },
};

/**
 * The grid, frozen into one JSON document by PostgreSQL.
 *
 * Names as well as ids, so the history stays readable without joining back
 * to masters whose rows may since have been retired. Ordered the way the
 * report prints, so two versions of one culture can be read side by side.
 */
const ISOLATE_SNAPSHOT = `
  COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'organismId',   i."organism_id",
        'organismName', o."name",
        'organismCode', o."code",
        'colonyCount',  i."colony_count",
        'note',         i."note",
        'susceptibilities', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'antibioticId',   s."antibiotic_id",
              'antibioticName', a."name",
              'antibioticCode', a."code",
              'interpretation', s."interpretation",
              'mic',            s."mic"
            ) ORDER BY a."display_order", a."name"
          )
          FROM "micro_susceptibilities" s
          JOIN "antibiotics" a ON a."id" = s."antibiotic_id" AND a."tenant_id" = s."tenant_id"
          WHERE s."micro_isolate_id" = i."id" AND s."tenant_id" = i."tenant_id"
        ), '[]'::jsonb)
      ) ORDER BY i."display_order", o."name"
    )
    FROM "micro_isolates" i
    JOIN "organisms" o ON o."id" = i."organism_id" AND o."tenant_id" = i."tenant_id"
    WHERE i."micro_result_id" = r."id" AND i."tenant_id" = r."tenant_id"
  ), '[]'::jsonb)
`;

/**
 * What each discipline copies into a version row.
 *
 * `INSERT ... SELECT` from the live table rather than from what a caller
 * sent, so the version records what the database actually holds — a
 * calculated parameter nobody typed, a NUMERIC rounded to the column's
 * scale, a grid assembled from three tables.
 */
const VERSION_INSERT: Record<ResultType, string> = {
  QUANTITATIVE: `
    INSERT INTO "result_versions"
      ("tenant_id", "result_id", "version_number", "value_numeric", "value_text",
       "unit", "flag", "status", "reason", "created_by")
    SELECT r."tenant_id", r."id", r."version", r."value_numeric", r."value_text",
           r."unit", r."flag", r."status", $3, $4
      FROM "results" r
     WHERE r."tenant_id" = $1 AND r."id" = ANY(CAST($2 AS uuid[]))
  `,
  MICROBIOLOGY: `
    INSERT INTO "micro_result_versions"
      ("tenant_id", "micro_result_id", "version_number", "culture_result", "colony_count",
       "note", "isolates", "status", "reason", "created_by")
    SELECT r."tenant_id", r."id", r."version", r."culture_result", r."colony_count",
           r."note", ${ISOLATE_SNAPSHOT}, r."status", $3, $4
      FROM "micro_results" r
     WHERE r."tenant_id" = $1 AND r."id" = ANY(CAST($2 AS uuid[]))
  `,
  NARRATIVE: `
    INSERT INTO "narrative_result_versions"
      ("tenant_id", "narrative_result_id", "version_number", "gross_description",
       "microscopy", "impression", "note", "status", "reason", "created_by")
    SELECT r."tenant_id", r."id", r."version", r."gross_description",
           r."microscopy", r."impression", r."note", r."status", $3, $4
      FROM "narrative_results" r
     WHERE r."tenant_id" = $1 AND r."id" = ANY(CAST($2 AS uuid[]))
  `,
};

/**
 * A result on an ordered test, whatever its shape — the `order_item_results`
 * view, read the way every caller of it reads it.
 *
 * A draft with nothing said in it is **not** outstanding work. Each
 * discipline decides what "something said" means and the view answers it as
 * `has_value`; without this a panel whose calculated parameter is waiting on
 * a missing input could never be finished.
 */
export const UNFINISHED = `(
  "status" IN ('SUBMITTED', 'UNDER_VERIFICATION')
  OR ("status" = 'DRAFT' AND "has_value")
)`;

/** The ordered test a result is being entered against, and its specimen. */
export interface SheetContext {
  orderItem: OrderItem;
  order: Order;
  resultType: ResultType;
  sample: Sample | null;
  linkedSampleCount: number;
  /**
   * Whether any specimen linked to this line ever reached the laboratory.
   *
   * `received_at` and not the current status: a tube rejected *after* it was
   * received keeps the timestamp, and a result correctly measured from it
   * must still be signable. What this distinguishes is a line nothing was
   * ever received for — see `assertVerifiable`.
   */
  anySampleReceived: boolean;
  /** When the specimen was taken — what a patient's age is computed at. */
  drawnAt: Date;
}

/**
 * The lifecycle every result moves through, whatever discipline reported it
 * (docs/PHASES.md §17, Phase 11.5).
 *
 * `DRAFT → SUBMITTED → UNDER_VERIFICATION → VERIFIED`, with `RELEASED`
 * reached by Phase 12, plus the two edges that run backwards and are not
 * edits: a rejection withdraws a statement, and an amendment supersedes one.
 *
 * ## Why this is one service and not three
 *
 * Phase 11.3 and 11.4 added two more result tables. Everything about how
 * those rows *move* is identical to how a quantitative result moves — who
 * may sign one, that it is never the person who reported it, that a
 * withdrawal is recorded with a reason, that a verified value is
 * superseded rather than edited. Copying those rules per discipline is how
 * three screens come to disagree about who may verify what, so the rules
 * live here once and the discipline is a table name.
 *
 * What each discipline keeps for itself is what it means to *state* a
 * value: a number against a parameter, a plate that has been read, an
 * impression that has been written. Those are `ResultsService`,
 * `MicrobiologyService` and `NarrativeService`.
 */
@Injectable()
export class ResultLifecycleService {
  /**
   * Whether this laboratory receives specimens before results are reported.
   *
   * Read once at construction from `REQUIRE_SPECIMEN_FOR_RESULTS`, and
   * **off by default** by explicit instruction (2026-12-21) — the field's
   * own note in `env.validation.ts` states what each position costs, and
   * `docs/UI_IMPLEMENTATION_PLAN.md` §V records the decision.
   *
   * It governs only the three refusals that are *about a tube*. A cancelled
   * order and a withdrawn line still close the sheet whatever this says:
   * those are not specimen tracking, they are the laboratory having decided
   * not to do the work.
   */
  private readonly requireSpecimen: boolean;

  /**
   * Whether a result needs a second person's signature before it counts as
   * reported.
   *
   * Read once at construction from `REQUIRE_RESULT_VERIFICATION`, and
   * **off by default** by explicit instruction (2026-12-21) — the field's
   * own note in `env.validation.ts` states what each position costs, and
   * `docs/UI_IMPLEMENTATION_PLAN.md` §W records the decision.
   *
   * It governs exactly two things, and they move together for the same
   * reason the specimen guards do: `recordStatement` signs on submission
   * when this is off, and `verify` stops refusing the person who entered
   * the result. Signing on submission while `verify` still refused its
   * author would be coherent, but leaving the author refused while nothing
   * auto-signs is the stranding this setting exists to prevent — one
   * technician on duty, a value submitted, and nobody permitted to move it
   * on.
   *
   * What it does **not** govern: critical-value acknowledgement before
   * release, amendment-by-supersession, and `assertVerifiable`. None of
   * those is about a second reader, and all three still stand.
   */
  private readonly requireVerification: boolean;

  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    const { workflow } = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
    this.requireSpecimen = workflow.requireSpecimenForResults;
    this.requireVerification = workflow.requireResultVerification;
  }

  /**
   * Whether this laboratory signs its results off separately — what the
   * entry screens read to decide whether `Submit` is the last act on a
   * sheet or the handover to somebody else.
   *
   * On the sheet response rather than in client configuration, next to
   * `blockedReason`, because it is the same kind of fact: what this
   * laboratory's procedure requires of the person at this screen.
   */
  get verificationRequired(): boolean {
    return this.requireVerification;
  }

  /**
   * One writer at a time on one ordered test, until the transaction ends.
   *
   * Without it two people saving together each find the sheet unmoved and the
   * second erases the first. An advisory lock rather than a row lock, because
   * a sheet nobody has saved yet has no row to lock.
   */
  async lockSheet(manager: EntityManager, orderItemId: string): Promise<void> {
    await manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [orderItemId]);
  }

  /**
   * The ordered test, its discipline and the specimen it was measured on.
   *
   * The specimen is reached through `sample_items`, never by matching
   * `tests.sample_type_id`: once a rejected sample has a replacement, both
   * carry the same sample type and that join cannot say which tube a
   * finding came from.
   *
   * `expected` is the discipline the caller's screen reports. A mismatch is
   * a 400 naming the discipline the test actually reports in, because the
   * honest answer to "enter a culture here" for a lipid profile is that the
   * test is not a culture — not an empty screen.
   */
  async loadSheet(
    context: TenantContext,
    orderItemId: string,
    expected: ResultType | null,
    manager?: EntityManager,
  ): Promise<SheetContext> {
    const items = manager
      ? this.repositories.inTransaction(OrderItem, context, manager)
      : this.repositories.for(OrderItem, context);

    // The visit's doctor travels with the order because every result sheet
    // now states who referred the patient — the same fact the report's head
    // carries (`ReportDocumentService`), resolved here once rather than by
    // three screens chasing the visit for it. It is a LEFT JOIN on an
    // indexed FK, and it loads on the write paths too, which is the price
    // of one loader for reads and writes rather than two that can disagree.
    const orderItem = await items.findByIdOrFail(orderItemId, {
      relations: { test: true, order: { patient: true, visit: { doctor: true } } },
    });

    this.repositories.assertBranchAuthorized(context, orderItem.order.branchId);

    if (orderItem.test === null) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          "That order line is a package charge rather than a test, so it has no results of its own.",
      });
    }

    const resultType = orderItem.test.resultType;

    if (expected !== null && resultType !== expected) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: `${orderItem.test.name} reports a ${resultType.toLowerCase()} result, which is not entered on this screen.`,
      });
    }

    const samples = await this.linkedSamples(context, orderItemId, manager);
    const sample = pickSample(samples);

    return {
      orderItem,
      order: orderItem.order,
      resultType,
      sample,
      linkedSampleCount: samples.length,
      anySampleReceived: samples.some((candidate) => candidate.receivedAt !== null),
      // A test needing no specimen has no draw date, so the order stands in.
      drawnAt: sample?.collectedAt ?? orderItem.order.createdAt,
    };
  }

  /** Why this test cannot be reported on yet, or null if it can. */
  blockedReason(sheet: SheetContext): string | null {
    if (sheet.order.status === "CANCELLED") {
      return "This order has been cancelled, so its tests are no longer to be reported.";
    }

    if (sheet.orderItem.status === "CANCELLED") {
      return "This test has been withdrawn from the order.";
    }

    // Everything below this line is about a **tube**, and a laboratory that
    // does not track collection has none of it to say. The two refusals
    // above are not specimen tracking and stand regardless.
    //
    // This is a setting rather than deleted code: the guards it governs are
    // the ones §R.2 found a real defect behind, and they stay fully tested
    // (`test/results.spec.ts` turns it on). Turning it back on is a
    // deployment decision, not a patch.
    if (!this.requireSpecimen) return null;

    // No specimen is linked to this line. Two very different reasons, and
    // conflating them is what §R.2's investigation turned up: this used to
    // return null for both, so a test nobody had configured opened for entry
    // as though it needed no tube — and a value could be stated, verified
    // and released for a patient from whom nothing was ever taken.
    if (sheet.linkedSampleCount === 0) {
      if (sheet.orderItem.test?.requiresSpecimen === false) {
        // Configured as needing none. `planForOrder` skipped it on purpose.
        return null;
      }

      return (
        "No specimen has been planned for this test, because the test does not say which " +
        "specimen type it needs. Set one under Master data → Tests, or mark the test as " +
        "needing no specimen. Results cannot be entered until a specimen has been drawn " +
        "and received."
      );
    }

    if (sheet.sample === null || sheet.sample.status === "REJECTED") {
      return "The specimen for this test was rejected. A replacement has to be drawn and received before results can be entered.";
    }

    if (sheet.sample.status !== "RECEIVED") {
      return "The specimen has not reached the laboratory yet. Results can be entered once it has been received.";
    }

    return null;
  }

  assertEnterable(sheet: SheetContext): void {
    const reason = this.blockedReason(sheet);
    if (reason === null) return;

    throw new ConflictException({ code: ApiErrorCode.CONFLICT, message: reason });
  }

  /**
   * Whether this sheet may be signed off.
   *
   * ## Why verification needs its own guard, and a narrower one
   *
   * `assertEnterable` closes the entry screen, which stops a *new* result
   * being stated for a patient from whom nothing was taken. It does nothing
   * for a result that is already past entry — and rows like that exist. The
   * catalogue this was found in had every test unconfigured, so the planner's
   * old silent skip planned no tubes at all for three orders, and three
   * values were entered against them and submitted. Entry is shut now;
   * those three sat one click from `VERIFIED` and from there a released
   * report, because `verify` asked nothing about the specimen.
   *
   * ## It asks whether a specimen ever reached the laboratory
   *
   * Deliberately **not** `blockedReason`, and deliberately not the current
   * status either. By verification time a sheet can legitimately have a
   * specimen that has since been rejected — a tube can be refused after its
   * result was submitted — and withholding the signature then would strand a
   * finding correctly made from a specimen the laboratory did hold. The same
   * reasoning keeps `assertAmendable` quiet about specimens altogether.
   *
   * So the question is `received_at`, which a rejection does not clear: did
   * any specimen for this line ever arrive? Every result entered through the
   * entry screen has one, because `blockedReason` refuses entry until a
   * linked sample is `RECEIVED`. A result with none reached its value by
   * some other route, and there is nothing it can have been measured from.
   *
   * ## Why "a tube is now planned" is not enough
   *
   * It was, in the first draft of this, and that was wrong in a way worth
   * recording. Re-planning the historical orders (`scripts/plan-specimens`)
   * gives those stranded results a `PENDING` tube — so a guard counting
   * linked samples would be satisfied by the repair itself, and the three
   * values entered against nothing would become signable because somebody
   * fixed the catalogue. Reception is the thing that cannot be conjured by
   * a backfill.
   */
  assertVerifiable(sheet: SheetContext): void {
    // The same switch `blockedReason` reads, and it has to be the same one:
    // a laboratory that may enter a result without a received tube cannot
    // then be refused the signature on it, or every result it takes would
    // be stranded at `SUBMITTED` for ever.
    if (!this.requireSpecimen) return;
    if (sheet.orderItem.test?.requiresSpecimen === false) return;
    if (sheet.anySampleReceived) return;

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        sheet.linkedSampleCount === 0
          ? "No specimen was ever planned for this test, so there is nothing these results " +
            "can have been measured from. They cannot be verified. Set a specimen type on " +
            "the test under Master data → Tests, then have the specimen planned, drawn and " +
            "received, and report the result against it."
          : "No specimen for this test has ever reached the laboratory, so there is nothing " +
            "these results can have been measured from. They cannot be verified until the " +
            "specimen has been collected and received.",
    });
  }

  /**
   * Whether a verified result on this line may be corrected.
   *
   * Narrower than `assertEnterable`, on purpose. Entry is blocked while the
   * specimen is not in the laboratory's hands, because a value has to come
   * from a tube somebody holds. An amendment corrects a value that was
   * already reported, and by then the specimen may well have been discarded
   * — refusing on that ground would leave a wrong number on a released
   * report with no way to correct it.
   */
  assertAmendable(sheet: SheetContext): void {
    if (sheet.order.status === "CANCELLED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "This order has been cancelled, so its results are no longer to be reported.",
      });
    }

    if (sheet.orderItem.status === "CANCELLED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "This test has been withdrawn from the order.",
      });
    }
  }

  // --------------------------------------------------------- the lifecycle

  /**
   * Take a submitted sheet up for review (`SUBMITTED → UNDER_VERIFICATION`).
   *
   * The state `docs/PRD.md` §18 and `docs/ARCHITECTURE.md` §25 both draw
   * between submission and verification. It says a verifier has the sheet,
   * so a second one does not start reading the same panel.
   *
   * A claim, not a gate: `verify` accepts a sheet in either state. Forcing
   * the step would add a round trip without adding a check, and a
   * laboratory with one verifier on duty would make it twice for every
   * panel. *Who* has it open is not recorded — there is no column for a
   * claimant, and `verified_by` is not it: a CHECK constraint ties that
   * column to a result actually being verified.
   */
  async review(context: TenantContext, orderItemId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const sheet = await this.loadSheet(context, orderItemId, null, manager);
      const spec = DISCIPLINES[sheet.resultType];

      const moved = await manager.query<{ id: string }[]>(
        `
          WITH moved AS (
            UPDATE "${spec.table}"
               SET "status" = 'UNDER_VERIFICATION', "updated_at" = now()
             WHERE "tenant_id" = $1 AND "order_item_id" = $2 AND "status" = 'SUBMITTED'
            RETURNING "id"
          )
          SELECT "id" FROM moved
        `,
        [context.tenantId, orderItemId],
      );

      if (moved.length === 0) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: "Nothing on this test is waiting to be reviewed.",
        });
      }
    });
  }

  /**
   * Verify a sheet (docs/PHASES.md Phase 11.5).
   *
   * ## Never by the person who entered it — while that is required
   *
   * The phase's completion criterion, and why `result:submit` and
   * `result:verify` are separate codes. A laboratory's check on itself is
   * that a second pair of eyes saw the finding; a system that let one
   * person do both would keep the paperwork and lose the check. Refused as
   * **403**, not 404: the caller can already read this result, so there is
   * nothing to conceal, and the honest answer is that this particular
   * person may not be the one to sign it.
   *
   * `REQUIRE_RESULT_VERIFICATION` stands that refusal down, because a
   * laboratory that signs on submission has already decided one person is
   * the whole of its check — see `requireVerification`. This method stays
   * reachable either way: it is how a row left at `SUBMITTED` before the
   * setting changed is moved on.
   *
   * ## What it writes, and what it does not
   *
   * The status, the verifier and the moment — and no version row, in any
   * discipline. Verification does not change what a result says, and a
   * critical-value acknowledgement is pinned to the version of what it
   * says (`docs/DATABASE.md` §26).
   *
   * The whole sheet moves together, because the sheet is the unit of entry
   * and of verification alike: verifying a panel one parameter at a time
   * would let half a liver function test reach a report.
   */
  async verify(context: TenantContext, orderItemId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const sheet = await this.loadSheet(context, orderItemId, null, manager);
      // Before anything is signed: a result with no specimen behind it at
      // all is not a finding, whatever state it reached.
      this.assertVerifiable(sheet);
      const spec = DISCIPLINES[sheet.resultType];

      const awaiting = await manager.query<{ id: string; entered_by: string | null }[]>(
        `
          SELECT "id", "entered_by" FROM "${spec.table}"
           WHERE "tenant_id" = $1 AND "order_item_id" = $2
             AND "status" = ANY(CAST($3 AS varchar[]))
        `,
        [context.tenantId, orderItemId, [...AWAITING_VERIFICATION]],
      );

      if (awaiting.length === 0) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message:
            `Nothing on this test is waiting to be verified. ` +
            `Results have to be submitted before they can be signed off.`,
        });
      }

      // The second pair of eyes, and the same switch `recordStatement`
      // reads. A laboratory that signs on submission cannot then refuse
      // the author the signature: `verify` is still how a row left at
      // `SUBMITTED` before the setting changed is moved on, and refusing
      // its author would strand exactly the rows this setting is meant to
      // free — a single-handed bench has nobody else to ask.
      if (this.requireVerification && awaiting.some((row) => row.entered_by === context.userId)) {
        throw new ForbiddenException({
          code: ApiErrorCode.FORBIDDEN,
          message:
            "You entered these results, so somebody else has to verify them. " +
            "A result is never verified by the person who reported it.",
        });
      }

      // Conditional on the statuses the caller was shown, so two verifiers
      // signing one sheet at once cannot both succeed.
      const signed = await manager.query<{ id: string }[]>(
        `
          WITH signed AS (
            UPDATE "${spec.table}"
               SET "status" = 'VERIFIED', "verified_by" = $4, "verified_at" = now(),
                   "updated_at" = now()
             WHERE "tenant_id" = $1 AND "order_item_id" = $2
               AND "status" = ANY(CAST($3 AS varchar[]))
            RETURNING "id"
          )
          SELECT "id" FROM signed
        `,
        [context.tenantId, orderItemId, [...AWAITING_VERIFICATION], context.userId],
      );

      if (signed.length !== awaiting.length) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message:
            `${spec.noun[0]?.toUpperCase() ?? ""}${spec.noun.slice(1)} has been changed by ` +
            "someone else since you loaded it. Reload and try again.",
        });
      }

      await this.settleWork(manager, context, sheet);
    });
  }

  /**
   * Send a sheet back to whoever reported it, with a reason
   * (docs/PRD.md §4, "request corrections").
   *
   * The findings stay on the rows — they are the reporter's to correct, and
   * blanking them would lose what was questioned — but the statuses go back
   * to `DRAFT`, which is what makes them editable again.
   *
   * ## Why this writes a version row and verification does not
   *
   * A rejection changes what the laboratory says: a finding that was stated
   * is stated no longer. That belongs in the history with who withdrew it
   * and why, so it takes the next version number like any other statement.
   * The consequence for a critical value is intended — an acknowledgement
   * pinned to the withdrawn version no longer stands.
   *
   * ## Why the different-person rule is not applied here
   *
   * `verify` refuses the person who entered the result, because that
   * signature is what a report rests on. A rejection puts nothing into the
   * record; it takes something out of it. Refusing it for the same person
   * would leave a mis-keyed submission with no way back in a laboratory
   * where the only holder of `result:verify` is the person who typed it.
   */
  async reject(context: TenantContext, orderItemId: string, reason: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const sheet = await this.loadSheet(context, orderItemId, null, manager);
      const spec = DISCIPLINES[sheet.resultType];

      const returned = await manager.query<{ id: string }[]>(
        `
          WITH returned AS (
            UPDATE "${spec.table}"
               SET "status" = 'DRAFT', "verified_by" = NULL, "verified_at" = NULL,
                   "updated_at" = now()
             WHERE "tenant_id" = $1 AND "order_item_id" = $2
               AND "status" = ANY(CAST($3 AS varchar[]))
            RETURNING "id"
          )
          SELECT "id" FROM returned
        `,
        [context.tenantId, orderItemId, [...AWAITING_VERIFICATION]],
      );

      if (returned.length === 0) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: "Nothing on this test is waiting to be verified, so there is nothing to return.",
        });
      }

      await this.recordVersions(
        manager,
        context,
        sheet.resultType,
        returned.map((row) => row.id),
        reason,
      );
    });
  }

  // ------------------------------------------------------------- versioning

  /**
   * Write the history row for each result whose standing just changed, and
   * move its `version` onto it (docs/DATABASE.md §26).
   *
   * ## When a version is written
   *
   * When a finding is **stated or withdrawn**: submission, an amendment,
   * and a rejection back to the reporter. Each is a change in what the
   * laboratory says about this patient, and each carries who made it and —
   * after the first — why.
   *
   * Verification is not on that list and deliberately so. It does not
   * change what the result says, only who stands behind it, and a
   * critical-value acknowledgement is pinned to `results.version` (§26.1).
   * Bumping the version for a signature would invalidate a telephone call
   * correctly made about the very number being signed, leaving a report
   * that cannot be released until somebody rings the clinician a second
   * time to read back an unchanged value.
   *
   * ## Two statements, not a loop
   *
   * The version number is `max(version_number) + 1`, or the row's own
   * `version` when it has no history — a first submission keeps version 1,
   * because a draft has none. Both the bump and the copy are set-based, and
   * the unique index on `(result_id, version_number)` is what stops two
   * concurrent statements from both claiming one.
   *
   * ## Private, and why
   *
   * Writing a version is half of stating a finding; `recordStatement` is
   * the whole of it, and signs where this laboratory signs on submission.
   * A discipline that reached this method directly would write the history
   * and skip the signature, which under `REQUIRE_RESULT_VERIFICATION=false`
   * means a result stated and stranded with no queue to wait in. `reject`
   * is the one legitimate caller of the half — a withdrawal has nothing to
   * sign — and it lives in this file.
   */
  private async recordVersions(
    manager: EntityManager,
    context: TenantContext,
    resultType: ResultType,
    ids: readonly string[],
    reason: string | null = null,
  ): Promise<void> {
    if (ids.length === 0) return;

    const spec = DISCIPLINES[resultType];

    await manager.query(
      `
        UPDATE "${spec.table}" AS r
           SET "version" = COALESCE(
                 (SELECT max(v."version_number") + 1
                    FROM "${spec.versionTable}" v
                   WHERE v."${spec.versionKey}" = r."id" AND v."tenant_id" = r."tenant_id"),
                 r."version")
         WHERE r."tenant_id" = $1 AND r."id" = ANY(CAST($2 AS uuid[]))
      `,
      [context.tenantId, [...ids]],
    );

    await manager.query(VERSION_INSERT[resultType], [
      context.tenantId,
      [...ids],
      reason,
      context.userId,
    ]);
  }

  /**
   * Record that a finding has been **stated** — everything a submission or
   * an amendment does to a result's standing, in one call.
   *
   * ## Why this exists rather than six copies
   *
   * Three disciplines each submit and each amend, and all six used to call
   * `recordVersions` and stop there, because stating a value and signing it
   * were always two separate acts. `REQUIRE_RESULT_VERIFICATION=false` makes
   * them one act, and "one act" is a rule about how a result *moves* — so it
   * lives here, with the rest of the lifecycle, and the six call sites say
   * `recordStatement` instead. A discipline that signed on its own would be
   * the fourth copy of the verification rules this service exists to prevent.
   *
   * `reject` deliberately still calls `recordVersions` directly. A
   * rejection withdraws a statement; there is nothing to sign.
   */
  async recordStatement(
    manager: EntityManager,
    context: TenantContext,
    sheet: SheetContext,
    ids: readonly string[],
    reason: string | null = null,
  ): Promise<void> {
    await this.recordVersions(manager, context, sheet.resultType, ids, reason);
    await this.signOnStatement(manager, context, sheet, ids);
  }

  /**
   * Sign a just-stated finding in the submitter's own name, where this
   * laboratory does not sign off separately (`REQUIRE_RESULT_VERIFICATION`).
   *
   * ## What it writes
   *
   * The same three columns `verify` writes, in the same transaction that
   * stated the value: `VERIFIED`, `verified_by` and `verified_at`.
   * `ck_results_verified_matches_status` ties the status and the verifier
   * together, so they can only be written as a set — which is the point.
   * A result that reached a report without anybody's name against it would
   * be worse than one signed by its author: `report_signatories` resolves
   * the printed attribution through `verified_by`, and with it null a
   * section would print no name at all.
   *
   * ## Why no version row
   *
   * For the reason `recordVersions` gives: verification does not change
   * what a result says. `recordStatement` has already written the version
   * for the statement itself, and a second row for the signature on the
   * same transaction would double every submission's history and unpin
   * every critical-value acknowledgement (`docs/DATABASE.md` §26.1).
   *
   * ## Why `assertVerifiable` still runs
   *
   * This is the one guard that must not be lost, and §R.2 is why. The
   * defect it was written for was a result entered against an order with no
   * tubes at all, sitting *one click from* `VERIFIED` and a released
   * report. This setting makes that click automatic — so the check that
   * something was ever received has to happen on this path too, or turning
   * verification off would quietly re-open the hole that closed. It cannot
   * fire on an ordinary submission (entry is already refused without a
   * received specimen) and cannot fire on an amendment (the value being
   * corrected was signed once already, and `received_at` is never
   * cleared), which is exactly what a guard against the unreachable should
   * look like.
   *
   * ## Only rows that are actually submitted
   *
   * `status = 'SUBMITTED'` in the predicate, not just the ids. A draft
   * `recordStatement` was handed — a calculated parameter whose inputs are
   * incomplete — is not a statement and must not be signed into one.
   */
  private async signOnStatement(
    manager: EntityManager,
    context: TenantContext,
    sheet: SheetContext,
    ids: readonly string[],
  ): Promise<void> {
    if (this.requireVerification) return;
    if (ids.length === 0) return;

    this.assertVerifiable(sheet);

    const spec = DISCIPLINES[sheet.resultType];

    await manager.query(
      `
        UPDATE "${spec.table}"
           SET "status" = 'VERIFIED', "verified_by" = $3, "verified_at" = now(),
               "updated_at" = now()
         WHERE "tenant_id" = $1 AND "id" = ANY(CAST($2 AS uuid[]))
           AND "status" = 'SUBMITTED'
      `,
      [context.tenantId, [...ids], context.userId],
    );

    // The closing half, exactly as `verify` does it: the last outstanding
    // value completes the line and the last live line completes the order.
    // Without this a laboratory with verification off would report
    // everything and never finish an order.
    await this.settleWork(manager, context, sheet);
  }

  // ---------------------------------------------------------- closing work

  /**
   * Mark the work finished, the first time a line has nothing outstanding.
   *
   * The closing half of what `SamplesService.startWork` opens, and the
   * transition `ORDER_STATUSES` describes as "driven by the sample and
   * result workflows of Phases 10 and 11". Without it an order that has
   * been fully reported sits at `IN_PROGRESS` for ever.
   *
   * It asks `order_item_results`, the view across all three disciplines, so
   * an order holding a culture and a lipid profile completes when both are
   * signed rather than when whichever discipline this service happened to
   * know about was.
   *
   * **The line** is complete when it carries at least one result and none
   * is short of verified. A parameter nobody entered does not hold it open:
   * laboratories report partial panels, and the verifier signing what was
   * measured is what finishes the job.
   *
   * **The order** is complete when every live line carrying a test is. A
   * package's charge row is skipped — it is money, not work.
   *
   * Nothing here runs backwards. An amendment leaves a completed order
   * completed: `ORDER_STATUSES` calls that status terminal, and a corrected
   * finding is a new version of a result rather than a reason to reopen the
   * order it belonged to.
   */
  async settleWork(
    manager: EntityManager,
    context: TenantContext,
    sheet: SheetContext,
  ): Promise<void> {
    const [outstanding] = await manager.query<{ count: string }[]>(
      `
        SELECT count(*) AS count FROM "order_item_results"
         WHERE "tenant_id" = $1 AND "order_item_id" = $2 AND ${UNFINISHED}
      `,
      [context.tenantId, sheet.orderItem.id],
    );

    if (Number(outstanding?.count ?? 0) > 0) return;

    const items = this.repositories.inTransaction(OrderItem, context, manager);

    await items.update(
      { id: sheet.orderItem.id, status: In(["PENDING", "IN_PROGRESS"]) },
      { status: "COMPLETED" as const },
    );

    const siblings = await items.find({ where: { orderId: sheet.order.id } });
    const live = siblings.filter((item) => item.testId !== null && item.status !== "CANCELLED");

    // Every live test line finished — including the one just updated, which
    // this re-read picks up.
    if (live.some((item) => item.status !== "COMPLETED")) return;

    await this.repositories
      .inTransaction(Order, context, manager)
      .update(
        { id: sheet.order.id, status: In(["CONFIRMED", "IN_PROGRESS"]) },
        { status: "COMPLETED" as const, version: sheet.order.version + 1 },
      );
  }

  // ------------------------------------------------------------- internals

  /** The samples carrying this test, newest first. */
  private async linkedSamples(
    context: TenantContext,
    orderItemId: string,
    manager?: EntityManager,
  ): Promise<Sample[]> {
    const links = await (
      manager
        ? this.repositories.inTransaction(SampleItem, context, manager)
        : this.repositories.for(SampleItem, context)
    ).find({ where: { orderItemId } });

    if (links.length === 0) return [];

    return (
      manager
        ? this.repositories.inTransaction(Sample, context, manager)
        : this.repositories.for(Sample, context)
    ).find({
      where: { id: In(links.map((link) => link.sampleId)) },
      order: { createdAt: "DESC" },
    });
  }
}

/**
 * Which specimen a result belongs to when a test has been drawn more than
 * once.
 *
 * The live one: a rejected sample keeps its links so that "this test was
 * run twice because the first tube haemolysed" stays answerable, but a
 * finding recorded today belongs to the tube the laboratory currently
 * holds. When every sample has been rejected the most recent is still
 * returned, so the screen can say what happened rather than showing
 * nothing.
 */
export function pickSample(samples: readonly Sample[]): Sample | null {
  return (
    samples.find((sample) => sample.status === "RECEIVED") ??
    samples.find((sample) => sample.status !== "REJECTED") ??
    samples[0] ??
    null
  );
}
