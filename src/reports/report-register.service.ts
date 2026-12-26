import { Injectable } from "@nestjs/common";
import type { SelectQueryBuilder } from "typeorm";

import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { phoneDigits } from "../common/http/phone-digits.js";
import type {
  OrderPriority,
  OrderStatus,
  PatientGender,
  ReportStatus,
  ResultType,
} from "../database/entities/status.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { Order } from "../orders/entities/order.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { REGISTER_STAGES } from "./dto/report-register.dto.js";
import type {
  RegisterStage,
  ReportRegisterQueryDto,
  ReportRegisterSummaryQueryDto,
} from "./dto/report-register.dto.js";

/**
 * A live test line: not withdrawn, and something somebody reports on.
 *
 * A package line carries a charge rather than a finding and has no test, so
 * it is excluded from both halves of the count — exactly as
 * `reportCoverage` already excludes it in the browser.
 */
const LIVE_LINE = `oi."status" <> 'CANCELLED' AND oi."test_id" IS NOT NULL`;

const LIVE_LINES = `(
  SELECT count(*) FROM "order_items" oi
   WHERE oi."order_id" = "order"."id" AND oi."tenant_id" = "order"."tenant_id"
     AND ${LIVE_LINE}
)`;

/**
 * Lines that have been reported.
 *
 * `order_items.status = 'COMPLETED'` and not a second reading of the
 * results: verification is what closes a line (Phase 11.5), and asking the
 * column it closes keeps this list agreeing with the order screen rather
 * than offering a sixth opinion about what "done" means.
 */
const REPORTED_LINES = `(
  SELECT count(*) FROM "order_items" oi
   WHERE oi."order_id" = "order"."id" AND oi."tenant_id" = "order"."tenant_id"
     AND ${LIVE_LINE} AND oi."status" = 'COMPLETED'
)`;

/**
 * Anything at all has been said about this order.
 *
 * Asked of `order_item_results`, the view across all three disciplines, so
 * a culture counts as progress on the same footing as a lipid profile — a
 * query against `results` alone is the bug that only shows up in a
 * microbiology laboratory (AGENTS.md).
 *
 * A **blank draft does not count**. A calculated parameter whose inputs are
 * incomplete stays a draft with no value as a matter of course (Phase
 * 11.2), so counting one would move every partially-configured panel out of
 * `NEW` the moment the sheet was opened and closed again.
 */
const STATED = `EXISTS (
  SELECT 1 FROM "order_items" oi
    JOIN "order_item_results" r
      ON r."order_item_id" = oi."id" AND r."tenant_id" = oi."tenant_id"
   WHERE oi."order_id" = "order"."id" AND oi."tenant_id" = "order"."tenant_id"
     AND ${LIVE_LINE}
     AND (r."status" <> 'DRAFT' OR r."has_value")
)`;

/**
 * The stage, decided by PostgreSQL — see `REGISTER_STAGES` for what the
 * five mean and why they are derived rather than stored.
 *
 * Settled in the same statement that pages the rows, for the reason
 * `WorklistService` gives: a page whose rows were classified in JavaScript
 * afterwards would disagree with its own total.
 *
 * The order of the branches is the whole of the logic. `AMENDED` is tested
 * first because it is the one state that must never be swallowed by
 * another; a generated report outranks the line counts because a report
 * that exists is a document waiting to go out whatever the lines say; and
 * `LIVE > 0` guards the "all lines reported" branch, so an order carrying
 * nothing but a package charge does not read as `FINAL` by vacuous truth.
 */
const STAGE = `
  CASE
    WHEN "report"."status" = 'AMENDED' THEN 'AMENDED'
    WHEN "report"."status" = 'RELEASED' THEN 'SIGNED_OFF'
    WHEN "report"."id" IS NOT NULL THEN 'FINAL'
    WHEN ${LIVE_LINES} > 0 AND ${REPORTED_LINES} = ${LIVE_LINES} THEN 'FINAL'
    WHEN ${STATED} THEN 'IN_PROGRESS'
    ELSE 'NEW'
  END
`;

/**
 * Whether the document the patient would be holding has actually gone out.
 *
 * Keyed on the **current version**, never on the report, which is the same
 * rule `report_deliveries` itself is built on: amending must not count as
 * delivered because the original was (Phase 12.3). A `SENT` delivery of a
 * superseded version therefore leaves this false, which is correct — that
 * patient has the wrong document.
 *
 * This replaces the printed/not-printed tally a register usually carries.
 * Nothing in this system records a print, and a counter that said `0/14`
 * about something nobody tracks would be a figure the screen invented.
 */
const DELIVERED = `EXISTS (
  SELECT 1 FROM "report_deliveries" d
   WHERE d."report_version_id" = "report"."current_version_id"
     AND d."tenant_id" = "report"."tenant_id"
     AND d."status" = 'SENT'
)`;

/** STAT, then urgent, then the rest. A released report is no longer waiting. */
const URGENCY = `
  CASE
    WHEN "report"."status" = 'RELEASED' THEN 2
    WHEN "order"."priority" = 'STAT' THEN 0
    WHEN "order"."priority" = 'URGENT' THEN 1
    ELSE 2
  END
`;

/** One registration, as the register reads it. */
export interface RegisterRow {
  orderId: string;
  orderNumber: string;
  registeredAt: Date;
  priority: OrderPriority;
  orderStatus: OrderStatus;
  stage: RegisterStage;
  branch: { id: string; name: string | null; code: string | null };
  patient: {
    id: string;
    name: string;
    code: string;
    gender: PatientGender;
    dateOfBirth: string | null;
    dobIsEstimated: boolean;
    phone: string | null;
  } | null;
  /** The referring doctor. Null is "self", which the screen says in words. */
  doctor: { id: string; name: string } | null;
  /** Live test lines, and how many of them have been reported. */
  lines: { total: number; reported: number };
  /** Null until somebody generates one. */
  report: {
    id: string;
    reportNumber: string;
    status: ReportStatus;
    versionNumber: number | null;
    releasedAt: Date | null;
    delivered: boolean;
  } | null;
  /** What was ordered. Filled by a second query — see `itemsFor`. */
  items: RegisterItem[];
}

export interface RegisterItem {
  orderItemId: string;
  testId: string;
  name: string;
  code: string;
  resultType: ResultType;
  status: string;
}

/** Every stage's count over the same window the list is showing. */
export interface RegisterSummary {
  from: string;
  to: string;
  total: number;
  counts: Record<RegisterStage, number>;
  /** Reports whose **current** version has actually been sent to somebody. */
  delivered: number;
  /** Released reports in the window — the denominator `delivered` is of. */
  released: number;
}

interface RawRow {
  order_id: string;
  order_number: string;
  registered_at: Date;
  priority: OrderPriority;
  order_status: OrderStatus;
  stage: RegisterStage;
  branch_id: string;
  branch_name: string | null;
  branch_code: string | null;
  visit_id: string;
  patient_id: string | null;
  first_name: string | null;
  last_name: string | null;
  patient_code: string | null;
  gender: PatientGender | null;
  date_of_birth: string | null;
  dob_is_estimated: boolean | null;
  phone: string | null;
  doctor_id: string | null;
  doctor_name: string | null;
  live_lines: string;
  reported_lines: string;
  report_id: string | null;
  report_number: string | null;
  report_status: ReportStatus | null;
  version_number: number | null;
  released_at: Date | null;
  delivered: boolean;
}

interface RawItem {
  order_id: string;
  order_item_id: string;
  test_id: string;
  name: string;
  code: string;
  result_type: ResultType;
  status: string;
}

interface RawCounts {
  total: string;
  new_count: string;
  in_progress_count: string;
  final_count: string;
  signed_off_count: string;
  amended_count: string;
  delivered: string;
  released: string;
}

/**
 * The reporting register — a day's registrations and how far each has got
 * towards a report.
 *
 * ## Why this is not the reports list
 *
 * `GET /reports` lists `reports` rows, which exist only once somebody has
 * generated a document. That is the right list for the release queue and
 * the wrong one for the question a reception desk asks all day: *of
 * everything registered today, what is still outstanding?* Two thirds of
 * that answer — registrations nobody has entered a value for, and ones
 * half-entered — have no `reports` row at all, so no filter over that table
 * can produce them.
 *
 * So the unit here is the **order**, the stage is derived from the records
 * that already move, and nothing is merged: a result is still not a report
 * (`docs/UI_UX.md` §3). What this adds is one list that spans the two.
 *
 * ## Three rules it inherits unchanged
 *
 * **Tenant-aware** — every query goes through `TenantScopedRepository`, so
 * the tenant predicate is applied last and cannot be overridden. The two
 * tables reached raw (`reports`, and the sub-selects) repeat it in their
 * join conditions, because a join matching on ids alone would be the one
 * place another laboratory's row could meet this one.
 *
 * **Branch-aware** — only the branches the membership may act in. An empty
 * grant lists nothing; it never means "all branches"
 * (docs/MULTI_TENANCY.md §11).
 *
 * **Permission-aware** — `report:read`, declared on the controller. The row
 * carries no money and no result value, so no second code is needed; the
 * screen's own actions re-check their own grants, and the server re-checks
 * every request behind them.
 *
 * ## What it deliberately does not say about specimens
 *
 * A row does **not** report whether a planned tube has reached the
 * laboratory. That was built and removed by explicit instruction, and it is
 * register item **B-24** (`docs/UI_IMPLEMENTATION_PLAN.md` §R.3, §U.5) —
 * deferred, not declined.
 *
 * The reason to keep it out rather than leave it: a one-bit "awaiting
 * specimen" is the thinnest possible answer to a question that has a real
 * shape — which tube, planned or drawn or received or rejected, and a
 * rejection needs a recollection before anything can be reported. The
 * collection queue already answers all of that properly, and a weaker
 * second answer on a different screen is how two surfaces start disagreeing
 * about where a specimen is.
 *
 * So do not re-add `EXISTS (… samples … 'PENDING')` here. When B-24 is
 * taken up it should carry the specimen's own state, not a boolean.
 */
@Injectable()
export class ReportRegisterService {
  constructor(private readonly repositories: TenantRepositoryFactory) {}

  async list(
    context: TenantContext,
    query: ReportRegisterQueryDto,
  ): Promise<Paginated<RegisterRow>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const branchIds = this.branchesInScope(context, query.branchId);

    // No branch access is no register — never all of it. Returning early
    // also keeps an `IN ()` out of the query, which PostgreSQL will not
    // parse.
    if (branchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const total = await this.scoped(context, branchIds, query).getCount();
    if (total === 0) return { rows: [], meta: paginatedMeta(page, pageSize, 0) };

    const direction = query.sort === "NEWEST" ? "DESC" : "ASC";

    const listing = selectRow(this.scoped(context, branchIds, query));

    if (query.sort === "URGENT") listing.orderBy(URGENCY, "ASC");

    const raw = await listing
      .addOrderBy(`"order"."created_at"`, direction)
      // Orders written in one transaction share `created_at` to the
      // microsecond, so the id breaks the tie and keeps the order stable
      // between requests — without it a row can appear on two pages.
      .addOrderBy(`"order"."id"`, direction)
      .offset(skip)
      .limit(take)
      .getRawMany<RawRow>();

    const items = await this.itemsFor(
      context,
      raw.map((row) => row.order_id),
    );

    return {
      rows: raw.map((row) => toRow(row, items.get(row.order_id) ?? [])),
      meta: paginatedMeta(page, pageSize, total),
    };
  }

  /**
   * What was registered at each of these visits, newest first.
   *
   * For a patient's history, which wants the register's own reading of a
   * registration and not its day or its filters. Withdrawn ones are here:
   * history is what happened.
   */
  async forVisits(
    context: TenantContext,
    visitIds: readonly string[],
  ): Promise<Map<string, RegisterRow[]>> {
    const grouped = new Map<string, RegisterRow[]>();
    const branchIds = this.branchesInScope(context);
    if (visitIds.length === 0 || branchIds.length === 0) return grouped;

    const raw = await selectRow(
      this.registrations(context, branchIds).andWhere("order.visitId IN (:...visitIds)", {
        visitIds,
      }),
    )
      .orderBy(`"order"."created_at"`, "DESC")
      .addOrderBy(`"order"."id"`, "DESC")
      .getRawMany<RawRow>();
    const items = await this.itemsFor(
      context,
      raw.map((row) => row.order_id),
    );

    for (const row of raw) {
      const list = grouped.get(row.visit_id) ?? [];
      list.push(toRow(row, items.get(row.order_id) ?? []));
      grouped.set(row.visit_id, list);
    }
    return grouped;
  }

  /**
   * Every stage's count over the window the list is showing.
   *
   * One `count(*) FILTER (...)` query for all seven figures rather than
   * seven list calls read for their `meta.total` — the construction
   * `DashboardService` is built on, and for the reason it states.
   *
   * It takes the same filters as the list **except the stage**, which is
   * the thing it counts. A tab row whose counts moved when you chose a tab
   * would be describing the selection rather than the day.
   */
  async summary(
    context: TenantContext,
    query: ReportRegisterSummaryQueryDto,
  ): Promise<RegisterSummary> {
    const { from, to } = this.window(query);
    const branchIds = this.branchesInScope(context, query.branchId);

    const empty: RegisterSummary = {
      from,
      to,
      total: 0,
      counts: { NEW: 0, IN_PROGRESS: 0, FINAL: 0, SIGNED_OFF: 0, AMENDED: 0 },
      delivered: 0,
      released: 0,
    };

    if (branchIds.length === 0) return empty;

    const counts = await this.scoped(context, branchIds, query)
      .select("count(*)", "total")
      .addSelect(`count(*) FILTER (WHERE ${STAGE} = 'NEW')`, "new_count")
      .addSelect(`count(*) FILTER (WHERE ${STAGE} = 'IN_PROGRESS')`, "in_progress_count")
      .addSelect(`count(*) FILTER (WHERE ${STAGE} = 'FINAL')`, "final_count")
      .addSelect(`count(*) FILTER (WHERE ${STAGE} = 'SIGNED_OFF')`, "signed_off_count")
      .addSelect(`count(*) FILTER (WHERE ${STAGE} = 'AMENDED')`, "amended_count")
      .addSelect(`count(*) FILTER (WHERE ${DELIVERED})`, "delivered")
      .addSelect(`count(*) FILTER (WHERE "report"."released_at" IS NOT NULL)`, "released")
      .getRawOne<RawCounts>();

    if (!counts) return empty;

    return {
      from,
      to,
      total: Number(counts.total),
      counts: {
        NEW: Number(counts.new_count),
        IN_PROGRESS: Number(counts.in_progress_count),
        FINAL: Number(counts.final_count),
        SIGNED_OFF: Number(counts.signed_off_count),
        AMENDED: Number(counts.amended_count),
      },
      delivered: Number(counts.delivered),
      released: Number(counts.released),
    };
  }

  // ------------------------------------------------------------- internals

  /**
   * The set of orders this register is about, before any projection.
   *
   * Built afresh for the count, the page and the summary rather than
   * shared: a builder carrying an explicit `select` list cannot also answer
   * `getCount()`, which is the same note `WorklistService` records.
   *
   * `reports` is joined by table name because `Order` has no relation to
   * it — the foreign key runs the other way, and the unique index on
   * `reports.order_id` is what makes the join safe without deduplication:
   * an order has at most one report.
   */
  private scoped(
    context: TenantContext,
    branchIds: readonly string[],
    query: Partial<ReportRegisterQueryDto>,
  ): SelectQueryBuilder<Order> {
    const { from, to } = this.window(query);

    const builder = this.registrations(context, branchIds)
      // A withdrawn registration is not work and is not reported on. It
      // stays retrievable through the order screen, which is where a
      // question about a cancellation belongs.
      .andWhere("order.status <> 'CANCELLED'")
      // `CAST(... AS date)`, never `x::date`: TypeORM rewrites named
      // parameters across the whole statement and mis-parses `::` doing it
      // (AGENTS.md). The closing bound is exclusive of the day after `to`
      // rather than inclusive of `to` itself, because the column is an
      // instant and the filter is a calendar date.
      .andWhere(
        `"order"."created_at" >= CAST(:from AS date)` +
          ` AND "order"."created_at" < CAST(:to AS date) + interval '1 day'`,
        { from, to },
      );

    if (query.priority) {
      builder.andWhere("order.priority = :priority", { priority: query.priority });
    }
    if (query.doctorId) {
      builder.andWhere("visit.doctorId = :doctorId", { doctorId: query.doctorId });
    }
    if (query.stage && query.stage !== "ALL") {
      builder.andWhere(`${STAGE} = :stage`, { stage: query.stage });
    }
    if (query.delivery === "UNSENT") {
      builder.andWhere(`"report"."status" = 'RELEASED' AND NOT ${DELIVERED}`);
    }
    if (query.search) {
      const phone = phoneDigits(query.search);
      builder.andWhere(
        `("order"."order_number" ILIKE :search` +
          ` OR "patient"."patient_code" ILIKE :search` +
          ` OR "patient"."first_name" ILIKE :search` +
          ` OR "patient"."last_name" ILIKE :search` +
          ` OR ("patient"."first_name" || ' ' || coalesce("patient"."last_name", '')) ILIKE :search` +
          (phone ? ` OR regexp_replace("patient"."phone", '\\D', '', 'g') LIKE :phone` : "") +
          ` OR "report"."report_number" ILIKE :search)`,
        {
          search: `%${query.search.trim().replace(/\s+/g, " ")}%`,
          ...(phone ? { phone: `%${phone}%` } : {}),
        },
      );
    }

    return builder;
  }

  /** Every registration in these branches, joined to all a row says. */
  private registrations(
    context: TenantContext,
    branchIds: readonly string[],
  ): SelectQueryBuilder<Order> {
    return this.repositories
      .for(Order, context)
      .createQueryBuilder("order")
      .leftJoin("order.patient", "patient")
      .leftJoin("order.branch", "branch")
      .leftJoin("order.visit", "visit")
      .leftJoin("visit.doctor", "doctor")
      .leftJoin(
        "reports",
        "report",
        `"report"."order_id" = "order"."id" AND "report"."tenant_id" = "order"."tenant_id"`,
      )
      .leftJoin(
        "report_versions",
        "version",
        `"version"."id" = "report"."current_version_id"` +
          ` AND "version"."tenant_id" = "report"."tenant_id"`,
      )
      .andWhere("order.branchId IN (:...branchIds)", { branchIds });
  }

  /**
   * What each order on the page asked for.
   *
   * A second query rather than an aggregate in the first: joining
   * `order_items` into a paginated statement multiplies the rows and breaks
   * `skip`/`take` — the note `OrderSummary` already carries — and
   * aggregating them into one text column would mean inventing a delimiter
   * that some test name eventually contains.
   *
   * Ordered as `OrdersService.itemsQuery` orders them, because a list that
   * named an order's tests in a different sequence from its own detail
   * screen would read as a different order.
   */
  private async itemsFor(
    context: TenantContext,
    orderIds: readonly string[],
  ): Promise<Map<string, RegisterItem[]>> {
    const grouped = new Map<string, RegisterItem[]>();
    if (orderIds.length === 0) return grouped;

    const raw = await this.repositories
      .for(OrderItem, context)
      .createQueryBuilder("item")
      // Inner: a package line carries a charge rather than a finding.
      .innerJoin("item.test", "test")
      .andWhere("item.orderId IN (:...orderIds)", { orderIds })
      .andWhere("item.status <> 'CANCELLED'")
      .select(`"item"."order_id"`, "order_id")
      .addSelect(`"item"."id"`, "order_item_id")
      .addSelect(`"item"."status"`, "status")
      .addSelect(`"test"."id"`, "test_id")
      .addSelect(`"test"."name"`, "name")
      .addSelect(`"test"."code"`, "code")
      .addSelect(`"test"."result_type"`, "result_type")
      .orderBy(`"test"."name"`, "ASC")
      .addOrderBy(`"item"."id"`, "ASC")
      .getRawMany<RawItem>();

    for (const row of raw) {
      const list = grouped.get(row.order_id) ?? [];
      list.push({
        orderItemId: row.order_item_id,
        testId: row.test_id,
        name: row.name,
        code: row.code,
        resultType: row.result_type,
        status: row.status,
      });
      grouped.set(row.order_id, list);
    }

    return grouped;
  }

  /**
   * The calendar window, as the browser stated it.
   *
   * One date means one day. A missing pair falls back to the server's own
   * date, which is only ever right by accident — every caller in this
   * codebase sends `todayIso()` for the reason `DashboardQueryDto` records.
   */
  private window(query: Pick<ReportRegisterQueryDto, "from" | "to">): {
    from: string;
    to: string;
  } {
    const today = new Date().toISOString().slice(0, 10);
    const from = query.from ?? query.to ?? today;
    const to = query.to ?? from;

    // A reversed pair is a typed URL, not an attack. Swapping is friendlier
    // than an empty list and cannot widen the window beyond what was asked.
    return from <= to ? { from, to } : { from: to, to: from };
  }

  /**
   * The branches listed — intersected with the grant, never substituted for
   * it (docs/MULTI_TENANCY.md §11).
   */
  private branchesInScope(context: TenantContext, requested?: string): string[] {
    const granted = [...context.authorizedBranchIds];
    if (requested === undefined) return granted;
    return granted.filter((id) => id === requested);
  }
}

/** The raw row, as the API states it. */
function toRow(row: RawRow, items: RegisterItem[]): RegisterRow {
  return {
    orderId: row.order_id,
    orderNumber: row.order_number,
    registeredAt: row.registered_at,
    priority: row.priority,
    orderStatus: row.order_status,
    stage: REGISTER_STAGES.includes(row.stage) ? row.stage : "NEW",
    branch: { id: row.branch_id, name: row.branch_name, code: row.branch_code },
    patient:
      row.patient_id === null
        ? null
        : {
            id: row.patient_id,
            name: [row.first_name, row.last_name].filter(Boolean).join(" "),
            code: row.patient_code ?? "",
            gender: row.gender ?? "OTHER",
            dateOfBirth: row.date_of_birth,
            dobIsEstimated: row.dob_is_estimated ?? false,
            phone: row.phone,
          },
    doctor:
      row.doctor_id === null || row.doctor_name === null
        ? null
        : { id: row.doctor_id, name: row.doctor_name },
    lines: { total: Number(row.live_lines), reported: Number(row.reported_lines) },
    report:
      row.report_id === null || row.report_number === null || row.report_status === null
        ? null
        : {
            id: row.report_id,
            reportNumber: row.report_number,
            status: row.report_status,
            versionNumber: row.version_number,
            releasedAt: row.released_at,
            delivered: row.delivered,
          },
    items,
  };
}

/** The columns `toRow` reads, wherever the rows came from. */
function selectRow(builder: SelectQueryBuilder<Order>): SelectQueryBuilder<Order> {
  return builder
    .select(`"order"."id"`, "order_id")
    .addSelect(`"order"."order_number"`, "order_number")
    .addSelect(`"order"."created_at"`, "registered_at")
    .addSelect(`"order"."priority"`, "priority")
    .addSelect(`"order"."status"`, "order_status")
    .addSelect(STAGE, "stage")
    .addSelect(`"order"."branch_id"`, "branch_id")
    .addSelect(`"order"."visit_id"`, "visit_id")
    .addSelect(`"branch"."name"`, "branch_name")
    .addSelect(`"branch"."code"`, "branch_code")
    .addSelect(`"patient"."id"`, "patient_id")
    .addSelect(`"patient"."first_name"`, "first_name")
    .addSelect(`"patient"."last_name"`, "last_name")
    .addSelect(`"patient"."patient_code"`, "patient_code")
    .addSelect(`"patient"."gender"`, "gender")
    .addSelect(`"patient"."date_of_birth"`, "date_of_birth")
    .addSelect(`"patient"."dob_is_estimated"`, "dob_is_estimated")
    .addSelect(`"patient"."phone"`, "phone")
    .addSelect(`"doctor"."id"`, "doctor_id")
    .addSelect(`"doctor"."name"`, "doctor_name")
    .addSelect(LIVE_LINES, "live_lines")
    .addSelect(REPORTED_LINES, "reported_lines")
    .addSelect(`"report"."id"`, "report_id")
    .addSelect(`"report"."report_number"`, "report_number")
    .addSelect(`"report"."status"`, "report_status")
    .addSelect(`"version"."version_number"`, "version_number")
    .addSelect(`"report"."released_at"`, "released_at")
    .addSelect(DELIVERED, "delivered");
}
