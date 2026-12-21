import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { SelectQueryBuilder } from "typeorm";

import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/env.validation.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import type { OrderPriority, ResultType } from "../database/entities/status.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { WorklistQueryDto, WorklistStage } from "./dto/worklist.dto.js";

/**
 * A result row that actually says something.
 *
 * A draft row with nothing in it is a blank line, not work in progress.
 * They exist because a calculated parameter whose inputs are not all
 * entered yields no value and is left as a draft rather than submitted as
 * something computed from nothing (docs/PHASES.md Phase 11.2) — so a
 * partially-reported panel routinely carries one, and treating it as
 * outstanding would leave the line on this list for ever.
 *
 * `has_value` is the `order_item_results` view answering that question in
 * each discipline's own terms: a measured value, a plate that has been
 * read, an impression that has been written.
 */
const HAS_VALUE = `r."has_value"`;

/** A stated value nobody has signed off, or a draft somebody is working. */
const UNFINISHED_RESULT = `(
  r."status" IN ('SUBMITTED', 'UNDER_VERIFICATION')
  OR (r."status" = 'DRAFT' AND ${HAS_VALUE})
)`;

/**
 * How far along an ordered test is, decided by PostgreSQL from the results
 * on it.
 *
 * `UNDER_VERIFICATION` counts as awaiting verification rather than as a
 * fourth stage: somebody has the sheet open, but the job still belongs to
 * the verification queue until it leaves it.
 *
 * Read only alongside `NOT_DONE` below. On its own it cannot tell "nothing
 * entered" from "everything verified" — both have no draft and nothing
 * submitted — and the two are opposite ends of the work.
 */
const STAGE = `
  CASE
    WHEN EXISTS (
      SELECT 1 FROM "order_item_results" r
      WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
        AND r."status" IN ('SUBMITTED', 'UNDER_VERIFICATION')
    ) THEN 'AWAITING_VERIFICATION'
    WHEN EXISTS (
      SELECT 1 FROM "order_item_results" r
      WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
        AND r."status" = 'DRAFT' AND ${HAS_VALUE}
    ) THEN 'IN_PROGRESS'
    ELSE 'PENDING'
  END
`;

/**
 * Still to be reported on.
 *
 * A line is finished when something on it has been verified and nothing on
 * it is still unfinished. Both halves are needed: without the first, a
 * line holding only blank drafts would read as finished; without the
 * second, an amendment would not bring a reported line back.
 *
 * A parameter nobody entered does **not** hold the line open. Laboratories
 * report partial panels, and the verifier signing what was measured is
 * what finishes the job (docs/PHASES.md Phase 11.2).
 */
const NOT_DONE = `NOT (
  EXISTS (
    SELECT 1 FROM "order_item_results" r
    WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
      AND r."status" IN ('VERIFIED', 'RELEASED')
  )
  AND NOT EXISTS (
    SELECT 1 FROM "order_item_results" r
    WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
      AND ${UNFINISHED_RESULT}
  )
)`;

/**
 * Work the laboratory can actually do.
 *
 * Three ways a line qualifies, and they are `ResultsService.blockedReason`
 * read back the other way round:
 *
 * - a **received specimen** is in the building;
 * - the test **needs no specimen** at all, which the test itself now says
 *   through `requires_specimen = false`. It used to be inferred from the
 *   absence of a planned specimen, which was the same conflation found
 *   everywhere else: a test nobody had configured also has no planned
 *   specimen, and it was therefore listed as work the laboratory could do —
 *   for a patient from whom nothing had been drawn;
 * - somebody has **already reported on it**, which puts it in the
 *   laboratory's hands whatever became of the tube afterwards. Without
 *   this last clause a submitted panel would vanish from the verification
 *   queue the moment its specimen was rejected, which is precisely when a
 *   verifier needs to see it.
 */
const HAS_WORK = `(
  "sample"."id" IS NOT NULL
  OR (
    "test"."requires_specimen" = false
    AND NOT EXISTS (
      SELECT 1 FROM "sample_items" si
      WHERE si."order_item_id" = "item"."id" AND si."tenant_id" = "item"."tenant_id"
    )
  )
  OR EXISTS (
    SELECT 1 FROM "order_item_results" r
    WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
  )
)`;

/**
 * Minutes from reception to verification, or to now while the line is
 * still outstanding (docs/PHASES.md Phase 11.5).
 *
 * The closing end is the **latest** verification on the line: a panel is
 * turned around when its last parameter is signed, not its first.
 */
const ELAPSED_MINUTES = `
  CASE
    WHEN "sample"."received_at" IS NULL THEN NULL
    ELSE EXTRACT(EPOCH FROM (
      COALESCE(
        (
          SELECT max(r."verified_at") FROM "order_item_results" r
          WHERE r."order_item_id" = "item"."id" AND r."tenant_id" = "item"."tenant_id"
        ),
        now()
      ) - "sample"."received_at"
    )) / 60
  END
`;

/** Past `tests.turnaround_time`. A test with no target cannot breach one. */
const BREACHED = `("test"."turnaround_time" IS NOT NULL
  AND ${ELAPSED_MINUTES} > "test"."turnaround_time")`;

/** One line of work, as the bench and the verification queue both see it. */
export interface WorklistRow {
  orderItemId: string;
  orderId: string;
  orderNumber: string;
  priority: OrderPriority;
  branchId: string;
  stage: WorklistStage;
  test: { id: string; name: string; code: string; resultType: ResultType } | null;
  department: { id: string; name: string } | null;
  patient: { id: string; name: string; code: string | null } | null;
  sample: { id: string; barcode: string; receivedAt: Date | null } | null;
  /** How long the line has been with the laboratory, in whole minutes. */
  elapsedMinutes: number | null;
  /** `tests.turnaround_time`, or null where the laboratory has not set one. */
  turnaroundTarget: number | null;
  /** Past its target. Reported, never hidden (docs/PHASES.md Phase 11.5). */
  breached: boolean;
}

interface RawRow {
  order_item_id: string;
  order_id: string;
  order_number: string;
  priority: OrderPriority;
  branch_id: string;
  stage: WorklistStage;
  test_id: string | null;
  test_name: string | null;
  test_code: string | null;
  result_type: ResultType | null;
  turnaround_target: number | null;
  department_id: string | null;
  department_name: string | null;
  patient_id: string | null;
  first_name: string | null;
  last_name: string | null;
  patient_code: string | null;
  sample_id: string | null;
  barcode: string | null;
  received_at: Date | null;
  elapsed_minutes: string | null;
  breached: boolean;
}

/**
 * The department worklist (docs/PHASES.md Phase 11.5).
 *
 * ## What it lists
 *
 * Received specimens whose tests have no verified result — the phase's own
 * words, widened by `HAS_WORK` to the two cases those words leave out: a
 * test that needs no specimen, and a line already reported on whose
 * specimen was rejected afterwards. A line still sitting in the collection
 * room is *not* on it, because nobody can do that work, and a worklist
 * carrying what cannot be done stops being read.
 *
 * This is also the screen Phase 11.2 deliberately did not build. Entry was
 * reached from a sample or an order because a thinner list here would have
 * been a second answer to the question this slice settles.
 *
 * ## Why the unit is the ordered test
 *
 * It matches the unit of entry (`docs/API.md` §17): a panel is entered,
 * checked and verified as one sheet, so a worklist of twenty parameters
 * would be twenty rows for one job.
 *
 * ## Why every question is asked of one view
 *
 * `order_item_results` is `results`, `micro_results` and
 * `narrative_results` in one shape. Before Phases 11.3 and 11.4 this
 * service asked `results` alone, and leaving it that way would have meant
 * a culture never appearing on the worklist that exists to say what the
 * laboratory owes — or three copies of the same predicate, drifting.
 *
 * ## Why PostgreSQL decides the stage
 *
 * The list is paginated, and a page whose rows were classified or filtered
 * in JavaScript afterwards would disagree with its own total. The stage,
 * the specimen and the turnaround are all settled in the same statement
 * that pages the rows.
 *
 * ## Grouping and order
 *
 * Department, then priority, then age — the phase's words again, and the
 * order a laboratory reads one department at a time. Oldest first within a
 * priority, which is the opposite of every list screen and deliberately
 * so: the STAT that has been waiting longest is the one in trouble.
 */
/**
 * Work the laboratory can do when it does not track specimens at all.
 *
 * Every live test line that nothing has been reported on — which is what
 * `HAS_WORK`'s three clauses reduce to once "is the tube here" has no
 * answer. `NOT_DONE` still applies, so a reported line still leaves the
 * queue.
 *
 * It must move with `ResultLifecycleService.requireSpecimen` and for the
 * same reason the verification guard does: a bench that may type a value
 * without a received tube must be able to *find* the line to type it
 * against, or the entry screen is reachable only by guessing a URL.
 */
const WORK_WITHOUT_SPECIMENS = `TRUE`;

@Injectable()
export class WorklistService {
  /** See `WORK_WITHOUT_SPECIMENS`, and the field's note in `env.validation.ts`. */
  private readonly requireSpecimen: boolean;

  constructor(
    private readonly repositories: TenantRepositoryFactory,
    config: ConfigService,
  ) {
    this.requireSpecimen =
      config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).workflow.requireSpecimenForResults;
  }

  async list(context: TenantContext, query: WorklistQueryDto): Promise<Paginated<WorklistRow>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const branchIds = this.branchesInScope(context, query.branchId);

    // No branch access is no work — never all of it. Returning early also
    // keeps an `IN ()` out of the query, which PostgreSQL will not parse.
    if (branchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const total = await this.scoped(context, branchIds, query).getCount();
    if (total === 0) return { rows: [], meta: paginatedMeta(page, pageSize, 0) };

    const rows = await this.scoped(context, branchIds, query)
      .select(`"item"."id"`, "order_item_id")
      .addSelect(`"order"."id"`, "order_id")
      .addSelect(`"order"."order_number"`, "order_number")
      .addSelect(`"order"."priority"`, "priority")
      .addSelect(`"order"."branch_id"`, "branch_id")
      .addSelect(STAGE, "stage")
      .addSelect(`"test"."id"`, "test_id")
      .addSelect(`"test"."name"`, "test_name")
      .addSelect(`"test"."code"`, "test_code")
      .addSelect(`"test"."result_type"`, "result_type")
      .addSelect(`"test"."turnaround_time"`, "turnaround_target")
      .addSelect(`"department"."id"`, "department_id")
      .addSelect(`"department"."name"`, "department_name")
      .addSelect(`"patient"."id"`, "patient_id")
      .addSelect(`"patient"."first_name"`, "first_name")
      .addSelect(`"patient"."last_name"`, "last_name")
      .addSelect(`"patient"."patient_code"`, "patient_code")
      .addSelect(`"sample"."id"`, "sample_id")
      .addSelect(`"sample"."barcode"`, "barcode")
      .addSelect(`"sample"."received_at"`, "received_at")
      .addSelect(ELAPSED_MINUTES, "elapsed_minutes")
      .addSelect(BREACHED, "breached")
      // NULLS LAST so a test with no department does not head the list.
      .orderBy(`"department"."name"`, "ASC", "NULLS LAST")
      .addOrderBy(
        `CASE "order"."priority" WHEN 'STAT' THEN 0 WHEN 'URGENT' THEN 1 ELSE 2 END`,
        "ASC",
      )
      .addOrderBy(`"sample"."received_at"`, "ASC", "NULLS LAST")
      // Specimens received in one transaction share `received_at` to the
      // microsecond, so the id breaks the tie and keeps the order stable
      // between requests — without it a row can appear on two pages.
      .addOrderBy(`"item"."id"`, "ASC")
      .offset(skip)
      .limit(take)
      .getRawMany<RawRow>();

    return { rows: rows.map(toRow), meta: paginatedMeta(page, pageSize, total) };
  }

  // ------------------------------------------------------------- internals

  /**
   * The set of order lines this worklist is about, before any projection.
   *
   * Built afresh for the count and for the page rather than shared: a
   * builder carrying an explicit `select` list cannot also answer
   * `getCount()`.
   *
   * ## The specimen join
   *
   * `sample_items` and `samples` are joined by table name rather than
   * through a relation, because `OrderItem` has none to them — the link is
   * deliberately a table and not a column on either side, so that a
   * rejected specimen keeps its links and a recollection stays answerable.
   *
   * The join is safe as an inner join without deduplication because at
   * most one **live** specimen carries a given test at a time, which
   * `SamplesService` enforces under the order's row lock when it plans one.
   * A rejected specimen is not live, so it cannot double a row here.
   *
   * Both halves repeat the tenant predicate. The scoped repository already
   * applies it to `item`, but these two tables are reached raw and a join
   * that only matched on ids would be the one place in the query where
   * another laboratory's row could meet this one.
   */
  private scoped(
    context: TenantContext,
    branchIds: readonly string[],
    query: Pick<WorklistQueryDto, "departmentId" | "stage" | "priority" | "breached" | "search">,
  ): SelectQueryBuilder<OrderItem> {
    const builder = this.repositories
      .for(OrderItem, context)
      .createQueryBuilder("item")
      .innerJoin("item.order", "order")
      // Inner: a package's charge row has no test, and it is money rather
      // than a specimen anybody reports on.
      .innerJoin("item.test", "test")
      // The specimen is matched through a scalar subquery rather than by
      // joining `sample_items` directly, so the join can only ever produce
      // one row per line. A line links to every specimen ever drawn for
      // it — a rejection keeps its links so the recollection stays
      // answerable — and joining those would double the row for exactly
      // the lines a technician most needs to see once.
      .leftJoin(
        "samples",
        "sample",
        `"sample"."tenant_id" = "item"."tenant_id" AND "sample"."id" = (
            SELECT si."sample_id"
            FROM "sample_items" si
            JOIN "samples" live
              ON live."id" = si."sample_id" AND live."tenant_id" = si."tenant_id"
            WHERE si."order_item_id" = "item"."id" AND si."tenant_id" = "item"."tenant_id"
              AND live."status" = 'RECEIVED'
            ORDER BY live."received_at" DESC
            LIMIT 1
         )`,
      )
      .leftJoin(
        "departments",
        "department",
        `"department"."id" = "test"."department_id"` +
          ` AND "department"."tenant_id" = "test"."tenant_id"`,
      )
      .leftJoin("order.patient", "patient")
      .andWhere("order.branchId IN (:...branchIds)", { branchIds })
      // A withdrawn order or line is not work.
      .andWhere("order.status <> 'CANCELLED'")
      .andWhere("item.status <> 'CANCELLED'")
      .andWhere(this.requireSpecimen ? HAS_WORK : WORK_WITHOUT_SPECIMENS)
      .andWhere(NOT_DONE);

    if (query.departmentId) {
      builder.andWhere("test.departmentId = :departmentId", { departmentId: query.departmentId });
    }
    if (query.priority) {
      builder.andWhere("order.priority = :priority", { priority: query.priority });
    }
    if (query.stage) {
      builder.andWhere(`${STAGE} = :stage`, { stage: query.stage });
    }
    // A breach is reported, never hidden: this filter exists so a
    // supervisor can open on the breaches, not so anyone can file them away.
    if (query.breached === "true") builder.andWhere(BREACHED);
    else if (query.breached === "false") builder.andWhere(`NOT ${BREACHED}`);

    if (query.search) {
      builder.andWhere(
        `("order"."order_number" ILIKE :search` +
          ` OR "sample"."barcode" ILIKE :search` +
          ` OR "patient"."patient_code" ILIKE :search` +
          ` OR "patient"."first_name" ILIKE :search` +
          ` OR "patient"."last_name" ILIKE :search` +
          ` OR "test"."name" ILIKE :search)`,
        { search: `%${query.search}%` },
      );
    }

    return builder;
  }

  /**
   * The branches counted — intersected with the grant, never substituted
   * for it (docs/MULTI_TENANCY.md §11).
   */
  private branchesInScope(context: TenantContext, requested?: string): string[] {
    const granted = [...context.authorizedBranchIds];
    if (requested === undefined) return granted;
    return granted.filter((id) => id === requested);
  }
}

function toRow(raw: RawRow): WorklistRow {
  const name = [raw.first_name, raw.last_name].filter(Boolean).join(" ").trim();

  return {
    orderItemId: raw.order_item_id,
    orderId: raw.order_id,
    orderNumber: raw.order_number,
    priority: raw.priority,
    branchId: raw.branch_id,
    stage: raw.stage,
    test:
      raw.test_id === null || raw.test_name === null || raw.test_code === null
        ? null
        : {
            id: raw.test_id,
            name: raw.test_name,
            code: raw.test_code,
            resultType: raw.result_type ?? "QUANTITATIVE",
          },
    department:
      raw.department_id === null || raw.department_name === null
        ? null
        : { id: raw.department_id, name: raw.department_name },
    patient:
      raw.patient_id === null
        ? null
        : { id: raw.patient_id, name: name === "" ? "—" : name, code: raw.patient_code },
    sample:
      raw.sample_id === null || raw.barcode === null
        ? null
        : { id: raw.sample_id, barcode: raw.barcode, receivedAt: raw.received_at },
    // An elapsed interval in minutes. The one number in this module that
    // may be a JavaScript number: nothing is derived from it and no
    // measurement passes through it — it is rounded for display and the
    // breach it is compared against was decided in SQL.
    elapsedMinutes: raw.elapsed_minutes === null ? null : Math.round(Number(raw.elapsed_minutes)),
    turnaroundTarget: raw.turnaround_target,
    breached: raw.breached,
  };
}
