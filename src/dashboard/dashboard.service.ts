import { Injectable } from "@nestjs/common";
import { In, IsNull, Not } from "typeorm";
import type { SelectQueryBuilder } from "typeorm";

import { Invoice } from "../billing/entities/invoice.entity.js";
import { Payment } from "../billing/entities/payment.entity.js";
import { FeaturesService } from "../common/features/features.service.js";
import { Doctor } from "../doctors/entities/doctor.entity.js";
import { LabBranding } from "../documents/entities/lab-branding.entity.js";
import { ReportSignatory } from "../files/entities/report-signatory.entity.js";
import { Test } from "../master-data/entities/test.entity.js";
import { needsAttention } from "../master-data/specimen-configuration.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import { Order } from "../orders/entities/order.entity.js";
import { Report } from "../reports/entities/report.entity.js";
import { Sample } from "../samples/entities/sample.entity.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { DashboardQueryDto } from "./dto/dashboard.dto.js";

/** How many rows a "needs attention" list shows before linking onward. */
const ATTENTION_ROWS = 5;

/** How long a laboratory counts as new. */
const NEW_FOR = "30 days";

/**
 * A received specimen with work still outstanding on it
 * (docs/PHASES.md §25, Phase 11.2).
 *
 * "Outstanding" is *at least one of its tests has nothing reported yet* —
 * a specimen carrying three tests with two submitted is still waiting. The
 * question is asked of `sample_items`, the explicit specimen-to-test link,
 * rather than by joining `tests.sample_type_id`, which is ambiguous once a
 * rejected sample has a replacement.
 *
 * A draft does not count as reported. It is working state that nobody has
 * stated, and a dashboard that treated it as progress would tell a
 * supervisor the bench was further along than it is.
 *
 * Asked of `order_item_results`, the view across all three disciplines, so
 * a specimen carrying a culture is counted on the same footing as one
 * carrying a lipid profile.
 */
const AWAITING_RESULTS = `
  "sample"."status" = 'RECEIVED' AND EXISTS (
    SELECT 1
    FROM "sample_items" si
    JOIN "order_items" oi
      ON oi."id" = si."order_item_id" AND oi."tenant_id" = si."tenant_id"
    WHERE si."sample_id" = "sample"."id"
      AND si."tenant_id" = "sample"."tenant_id"
      AND oi."status" <> 'CANCELLED'
      AND oi."test_id" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "order_item_results" r
        WHERE r."order_item_id" = oi."id"
          AND r."tenant_id" = oi."tenant_id"
          AND r."status" <> 'DRAFT'
      )
  )
`;

/**
 * `SamplesService`'s rule, kept here because this service imports no module: a
 * planned tube whose tests were all taken off is not waiting to be drawn.
 */
const STILL_WANTED = `("sample"."status" <> 'PENDING' OR EXISTS (
  SELECT 1
    FROM "sample_items" si
    JOIN "order_items" oi
      ON oi."id" = si."order_item_id" AND oi."tenant_id" = si."tenant_id"
   WHERE si."sample_id" = "sample"."id"
     AND si."tenant_id" = "sample"."tenant_id"
     AND oi."status" <> 'CANCELLED'))`;

/** An ordered test somebody has stated a result for. A draft states nothing. */
const HAS_RESULT = `
  EXISTS (
    SELECT 1 FROM "order_item_results" r
    WHERE r."order_item_id" = "item"."id"
      AND r."tenant_id" = "item"."tenant_id"
      AND r."status" <> 'DRAFT'
  )
`;

/**
 * An ordered test with a stated value nobody has signed off
 * (docs/PHASES.md §25, Phase 11.5).
 *
 * Counted per **line**, not per parameter: a verifier signs a panel as one
 * sheet, so a lipid profile awaiting verification is one job and not five.
 *
 * Deliberately a second copy of what `WorklistService` asks, rather than a
 * call into it. This service owns no tables and imports no module — every
 * figure is an aggregate it reaches through `TenantScopedRepository` — and
 * importing `ResultsModule` for one count would trade that for a
 * dependency edge. `test/dashboard.spec.ts` asserts the tile and the
 * worklist agree, which is the thing that actually has to stay true.
 */
const AWAITING_VERIFICATION = `
  "item"."status" <> 'CANCELLED' AND "item"."test_id" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "order_item_results" r
    WHERE r."order_item_id" = "item"."id"
      AND r."tenant_id" = "item"."tenant_id"
      AND r."status" IN ('SUBMITTED', 'UNDER_VERIFICATION')
  )
`;

/**
 * When the line's finding was first stated — what "waiting longest" means.
 *
 * The three version tables in one union rather than a fourth view: this is
 * the only question anything asks of them together, and a view earns its
 * place by being asked repeatedly (`order_item_results` is, by three
 * callers).
 */
const SUBMITTED_AT = `(
  SELECT min(v."created_at") FROM (
    SELECT rv."created_at", r."order_item_id", r."tenant_id"
      FROM "result_versions" rv
      JOIN "results" r ON r."id" = rv."result_id" AND r."tenant_id" = rv."tenant_id"
    UNION ALL
    SELECT mv."created_at", m."order_item_id", m."tenant_id"
      FROM "micro_result_versions" mv
      JOIN "micro_results" m ON m."id" = mv."micro_result_id" AND m."tenant_id" = mv."tenant_id"
    UNION ALL
    SELECT nv."created_at", n."order_item_id", n."tenant_id"
      FROM "narrative_result_versions" nv
      JOIN "narrative_results" n
        ON n."id" = nv."narrative_result_id" AND n."tenant_id" = nv."tenant_id"
  ) v
  WHERE v."order_item_id" = "item"."id" AND v."tenant_id" = "item"."tenant_id"
)`;

/**
 * A report nobody has sent (docs/PHASES.md §25, Phase 12.2).
 *
 * Two statuses, because two different things are waiting: `GENERATED` is a
 * document that has never gone out, and `AMENDED` is one whose released
 * version has been superseded — so the patient holds a report the
 * laboratory no longer stands behind. The second is the more urgent of the
 * two and would be invisible if the tile counted only the first.
 */
const AWAITING_RELEASE = `"report"."status" IN ('GENERATED', 'AMENDED')`;

export interface DashboardSummary {
  /** Echoed back so the screen can say what it counted. */
  readonly date: string;
  readonly branchIds: readonly string[];
  readonly orders?: OrdersSection;
  readonly samples?: SamplesSection;
  readonly results?: ResultsSection;
  readonly reports?: ReportsSection;
  readonly billing?: BillingSection;
  readonly setup?: SetupSection;
}

/**
 * The first steps of a new laboratory, each answered by the records themselves
 * (docs/DESIGN.md §25). Sent to the account owner alone, for the first 30 days.
 */
interface SetupSection {
  /** An address or a telephone number, which is what a bill and a report print. */
  readonly details: boolean;
  readonly tests: boolean;
  /** Somebody besides the owner. */
  readonly team: boolean;
  readonly firstCase: boolean;
}

/** The Getting started guide: those four, and the way to a first report. */
interface GettingStarted extends SetupSection {
  readonly logo: boolean;
  readonly signatory: boolean;
  /** Every test in use has a price and can be ordered. */
  readonly prices: boolean;
  readonly doctor: boolean;
  readonly payment: boolean;
  /** A result stated for any test, of any kind. */
  readonly results: boolean;
  /** Absent where the server or the plan makes no reports. */
  readonly report: boolean | undefined;
}

/**
 * §25's last tile, added by the slice that gives it data — Phase 12.2.
 *
 * With this, none of the six §25 named is absent any more.
 */
interface ReportsSection {
  readonly awaitingRelease: number;
  readonly oldestAwaiting: readonly AwaitingReport[];
}

interface AwaitingReport {
  readonly id: string;
  readonly reportNumber: string;
  readonly status: string;
  readonly generatedAt: Date | null;
  readonly patientName: string | null;
  readonly patientCode: string | null;
}

/**
 * §25's "Results Awaiting Verification" tile, added by the slice that
 * gives it data — Phase 11.5 — exactly as §25 says each absent tile
 * should be. The one still missing, reports awaiting release, belongs to
 * Phase 12.2 and stays absent rather than zero until then.
 */
interface ResultsSection {
  readonly awaitingVerification: number;
  readonly oldestAwaiting: readonly AwaitingResult[];
}

interface AwaitingResult {
  readonly orderItemId: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly priority: string;
  readonly testName: string | null;
  readonly departmentName: string | null;
  readonly submittedAt: Date | null;
  readonly patientName: string | null;
  readonly patientCode: string | null;
}

interface OrdersSection {
  readonly today: number;
  readonly active: number;
  readonly urgent: readonly UrgentOrder[];
}

interface UrgentOrder {
  readonly id: string;
  readonly orderNumber: string;
  readonly priority: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly patientName: string | null;
  readonly patientCode: string | null;
}

interface SamplesSection {
  readonly awaitingCollection: number;
  readonly awaitingReception: number;
  /**
   * Absent — not zero — for a caller who cannot read results.
   *
   * The figure is about specimens but the screen it sends someone to is
   * the result sheet, so it follows the permission for that screen. A
   * sample collector sees the two counts that are their own work and is
   * not told about a queue they cannot open.
   */
  readonly awaitingResults?: number;
  readonly oldestPending: readonly PendingSample[];
}

interface PendingSample {
  readonly id: string;
  readonly barcode: string;
  readonly createdAt: Date;
  readonly sampleTypeName: string | null;
  readonly orderNumber: string | null;
  readonly priority: string | null;
  readonly patientName: string | null;
  readonly patientCode: string | null;
}

interface BillingSection {
  /** NUMERIC, summed in SQL, carried as a string. Never a JavaScript number. */
  readonly outstanding: string;
  readonly unpaidCount: number;
  readonly unpaid: readonly UnpaidInvoice[];
  /** Newest first, voided ones included. Absent without `payment:read`. */
  readonly recentPayments?: readonly RecentPayment[];
}

interface RecentPayment {
  readonly id: string;
  readonly paymentNumber: string;
  readonly amount: string;
  readonly method: string;
  readonly status: string;
  readonly paidAt: Date;
  readonly invoiceId: string;
  readonly invoiceNumber: string;
  readonly patientName: string | null;
  readonly patientCode: string | null;
}

interface UnpaidInvoice {
  readonly id: string;
  readonly invoiceNumber: string;
  readonly balanceAmount: string;
  readonly total: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly patientName: string | null;
  readonly patientCode: string | null;
}

/**
 * What needs attention right now (docs/PHASES.md §25, docs/DESIGN.md §25).
 *
 * ## Three rules this service is built around
 *
 * **Tenant-aware** — every query goes through `TenantScopedRepository`, so
 * the tenant predicate is applied last and cannot be overridden.
 *
 * **Branch-aware** — counts cover only the branches the membership may act
 * in. An empty grant counts nothing; it never means "all branches"
 * (docs/MULTI_TENANCY.md §11).
 *
 * **Permission-aware** — a section is computed only if the caller could
 * open the screen it links to. Its query is not run otherwise, so this is
 * not a display filter over data already fetched.
 *
 * ## Why the counts are aggregates, not list totals
 *
 * The obvious cheap implementation is to call the existing list endpoints
 * and read `meta.total` off each. It would mean five round trips to render
 * one screen, and every one of them would fetch a page of rows the
 * dashboard then throws away. These are `count(*) FILTER (...)` in one
 * query per domain: three queries for six figures, and no rows crossing the
 * wire that nobody reads.
 *
 * ## What is deliberately missing
 *
 * §25 names six tiles and, as of Phase 12.2, all six have data. Each
 * arrived with the slice that gave it some — samples awaiting results with
 * 11.2, results awaiting verification with 11.5, reports awaiting release
 * with 12.2 — rather than being shipped early as a zero. A tile reading
 * "0 awaiting release" is not an empty queue; it is a feature that has not
 * been built, and a dashboard whose job is to say what needs attention must
 * not say "nothing" when it means "I cannot see".
 *
 * That rule still applies **within** a section: a figure the caller has no
 * permission for is omitted, never zeroed.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly features: FeaturesService,
  ) {}

  async summary(context: TenantContext, query: DashboardQueryDto): Promise<DashboardSummary> {
    const date = query.date ?? new Date().toISOString().slice(0, 10);
    const branchIds = this.branchesInScope(context, query.branchId);

    // No branch access means nothing to report. Returning early keeps an
    // `IN ()` with an empty list out of every query below, which PostgreSQL
    // will not parse.
    if (branchIds.length === 0) {
      return { date, branchIds, ...this.emptySections(context) };
    }

    const [orders, samples, results, reports, billing, setup] = await Promise.all([
      context.permissions.has("order:read")
        ? this.ordersSection(context, branchIds, date)
        : undefined,
      context.permissions.has("sample:read") ? this.samplesSection(context, branchIds) : undefined,
      context.permissions.has("result:read") ? this.resultsSection(context, branchIds) : undefined,
      context.permissions.has("report:read") ? this.reportsSection(context, branchIds) : undefined,
      context.permissions.has("billing:read") ? this.billingSection(context, branchIds) : undefined,
      this.setupSection(context),
    ]);

    return { date, branchIds, orders, samples, results, reports, billing, setup };
  }

  /** The whole laboratory, whichever branch is chosen: it is set up once. */
  private async setupSection(context: TenantContext): Promise<SetupSection | undefined> {
    if (!context.isOwner) return undefined;

    const isNew = await this.repositories
      .for(TenantMembership, context)
      .createQueryBuilder("membership")
      .andWhere("membership.isOwner")
      .andWhere("membership.createdAt > now() - CAST(:newFor AS interval)", { newFor: NEW_FOR })
      .getExists();
    if (!isNew) return undefined;

    return this.firstSteps(context);
  }

  /** What the welcome and the guide both ask, so they cannot disagree. */
  private async firstSteps(context: TenantContext): Promise<SetupSection> {
    const [details, tests, team, firstCase] = await Promise.all([
      this.repositories
        .for(LabBranding, context)
        .createQueryBuilder("branding")
        .andWhere("(branding.address <> '' OR branding.phone <> '')")
        .getExists(),
      this.repositories.for(Test, context).exists({}),
      this.repositories.for(TenantMembership, context).exists({ isOwner: false }),
      this.repositories.for(Order, context).exists({}),
    ]);
    return { details, tests, team, firstCase };
  }

  /**
   * How far the laboratory has come, from its first settings to its first
   * released report. Read from the records each time and never stored, so a step
   * cannot say done when it is not.
   *
   * The whole laboratory, whichever branches the caller has: these are yes or no
   * about it, and say nothing of any patient.
   */
  async gettingStarted(context: TenantContext): Promise<GettingStarted> {
    const [first, logo, signatory, prices, doctor, payment, results, report] = await Promise.all([
      this.firstSteps(context),
      this.repositories.for(LabBranding, context).exists({ logoFileId: Not(IsNull()) }),
      this.repositories.for(ReportSignatory, context).exists({ status: "ACTIVE" }),
      this.testsReady(context),
      this.repositories.for(Doctor, context).exists({}),
      this.repositories.for(Payment, context).exists({ status: "COMPLETED" }),
      this.repositories
        .for(OrderItem, context)
        .createQueryBuilder("item")
        .andWhere(HAS_RESULT)
        .getExists(),
      // Left out, not false, where reports cannot be made: it could never be done.
      this.features.isEnabled("reports", context)
        ? this.repositories.for(Report, context).exists({ status: In(["RELEASED", "AMENDED"]) })
        : undefined,
    ]);
    return { ...first, logo, signatory, prices, doctor, payment, results, report };
  }

  /**
   * Whether there are tests in use and none is waiting on a price or a specimen
   * type. Retired tests are on no bill.
   */
  private async testsReady(context: TenantContext): Promise<boolean> {
    const tests = this.repositories.for(Test, context);
    const [some, waiting] = await Promise.all([
      tests.exists({ status: "ACTIVE" }),
      tests
        .createQueryBuilder("test")
        .andWhere("test.status = 'ACTIVE'")
        .andWhere(needsAttention("test"))
        .getExists(),
    ]);
    return some && !waiting;
  }

  /**
   * The branches counted.
   *
   * A requested branch is *intersected* with the grant, never substituted
   * for it — asking for someone else's branch narrows to nothing, which is
   * the same thing the samples worklist does.
   */
  private branchesInScope(context: TenantContext, requested?: string): string[] {
    const granted = [...context.authorizedBranchIds];
    if (requested === undefined) return granted;
    return granted.filter((id) => id === requested);
  }

  /** Sections the caller may see, all empty. Used when no branch is granted. */
  private emptySections(context: TenantContext) {
    return {
      orders: context.permissions.has("order:read")
        ? { today: 0, active: 0, urgent: [] }
        : undefined,
      samples: context.permissions.has("sample:read")
        ? {
            awaitingCollection: 0,
            awaitingReception: 0,
            ...(context.permissions.has("result:read") ? { awaitingResults: 0 } : {}),
            oldestPending: [],
          }
        : undefined,
      results: context.permissions.has("result:read")
        ? { awaitingVerification: 0, oldestAwaiting: [] }
        : undefined,
      reports: context.permissions.has("report:read")
        ? { awaitingRelease: 0, oldestAwaiting: [] }
        : undefined,
      billing: context.permissions.has("billing:read")
        ? {
            outstanding: "0.00",
            unpaidCount: 0,
            unpaid: [],
            ...(context.permissions.has("payment:read") ? { recentPayments: [] } : {}),
          }
        : undefined,
    };
  }

  private async ordersSection(
    context: TenantContext,
    branchIds: readonly string[],
    date: string,
  ): Promise<OrdersSection> {
    const scope = (builder: SelectQueryBuilder<Order>) =>
      builder
        .andWhere("order.branchId IN (:...branchIds)", { branchIds })
        .andWhere("order.status <> 'CANCELLED'");

    const counts = await scope(this.repositories.for(Order, context).createQueryBuilder("order"))
      .select(
        // The closing bound is exclusive of the next day rather than
        // inclusive of this one: `date` is a calendar date and the column
        // is an instant, so `<=` would drop everything after midnight.
        // `CAST(... AS date)`, not `::date`: TypeORM rewrites named
        // parameters across the whole statement and mis-parses the `::`
        // cast operator while doing it.
        `count(*) FILTER (WHERE "order"."created_at" >= CAST(:date AS date)` +
          ` AND "order"."created_at" < CAST(:date AS date) + interval '1 day')`,
        "today",
      )
      .addSelect(
        `count(*) FILTER (WHERE "order"."status" IN ('CONFIRMED', 'IN_PROGRESS'))`,
        "active",
      )
      .setParameter("date", date)
      .getRawOne<{ today: string; active: string }>();

    const urgent = await scope(this.repositories.for(Order, context).createQueryBuilder("order"))
      .leftJoin("order.patient", "patient")
      .select(`"order"."id"`, "id")
      .addSelect(`"order"."order_number"`, "order_number")
      .addSelect(`"order"."priority"`, "priority")
      .addSelect(`"order"."status"`, "status")
      .addSelect(`"order"."created_at"`, "created_at")
      .addSelect(`"patient"."first_name"`, "first_name")
      .addSelect(`"patient"."last_name"`, "last_name")
      .addSelect(`"patient"."patient_code"`, "patient_code")
      .andWhere("order.priority <> 'ROUTINE'")
      .andWhere("order.status IN ('CONFIRMED', 'IN_PROGRESS')")
      // Oldest first: an urgent order that has been waiting longest is the
      // one in trouble. This is the opposite of every list screen, which
      // shows newest first, and deliberately so.
      .orderBy(`"order"."created_at"`, "ASC")
      .limit(ATTENTION_ROWS)
      .getRawMany<RawOrder>();

    return {
      today: Number(counts?.today ?? 0),
      active: Number(counts?.active ?? 0),
      urgent: urgent.map((row) => ({
        id: row.id,
        orderNumber: row.order_number,
        priority: row.priority,
        status: row.status,
        createdAt: row.created_at,
        patientName: fullName(row.first_name, row.last_name),
        patientCode: row.patient_code,
      })),
    };
  }

  private async samplesSection(
    context: TenantContext,
    branchIds: readonly string[],
  ): Promise<SamplesSection> {
    const scope = (builder: SelectQueryBuilder<Sample>) =>
      builder
        .innerJoin("sample.order", "order")
        .andWhere("sample.branchId IN (:...branchIds)", { branchIds })
        // A cancelled order's specimens are not work anybody should do.
        .andWhere("order.status <> 'CANCELLED'")
        .andWhere(STILL_WANTED);

    // A third figure only for a caller who could open the screen it links
    // to, and computed in the same statement rather than a second one.
    const seesResults = context.permissions.has("result:read");

    const countsQuery = scope(this.repositories.for(Sample, context).createQueryBuilder("sample"))
      .select(`count(*) FILTER (WHERE "sample"."status" = 'PENDING')`, "awaitingCollection")
      .addSelect(`count(*) FILTER (WHERE "sample"."status" = 'COLLECTED')`, "awaitingReception");

    if (seesResults) {
      countsQuery.addSelect(`count(*) FILTER (WHERE ${AWAITING_RESULTS})`, "awaitingResults");
    }

    const counts = await countsQuery.getRawOne<{
      awaitingCollection: string;
      awaitingReception: string;
      awaitingResults?: string;
    }>();

    const oldestPending = await scope(
      this.repositories.for(Sample, context).createQueryBuilder("sample"),
    )
      .leftJoin("sample.sampleType", "sampleType")
      .leftJoin("order.patient", "patient")
      .select(`"sample"."id"`, "id")
      .addSelect(`"sample"."barcode"`, "barcode")
      .addSelect(`"sample"."created_at"`, "created_at")
      .addSelect(`"sampleType"."name"`, "sample_type_name")
      .addSelect(`"order"."order_number"`, "order_number")
      .addSelect(`"order"."priority"`, "priority")
      .addSelect(`"patient"."first_name"`, "first_name")
      .addSelect(`"patient"."last_name"`, "last_name")
      .addSelect(`"patient"."patient_code"`, "patient_code")
      .andWhere("sample.status = 'PENDING'")
      // STAT before urgent before routine, then oldest — the order a
      // collection room actually works in.
      .orderBy(`CASE "order"."priority" WHEN 'STAT' THEN 0 WHEN 'URGENT' THEN 1 ELSE 2 END`, "ASC")
      .addOrderBy(`"sample"."created_at"`, "ASC")
      // Samples planned together share a `created_at` to the microsecond,
      // so the barcode breaks the tie and keeps the order stable between
      // requests.
      .addOrderBy(`"sample"."barcode"`, "ASC")
      .limit(ATTENTION_ROWS)
      .getRawMany<RawSample>();

    return {
      awaitingCollection: Number(counts?.awaitingCollection ?? 0),
      awaitingReception: Number(counts?.awaitingReception ?? 0),
      ...(seesResults ? { awaitingResults: Number(counts?.awaitingResults ?? 0) } : {}),
      oldestPending: oldestPending.map((row) => ({
        id: row.id,
        barcode: row.barcode,
        createdAt: row.created_at,
        sampleTypeName: row.sample_type_name,
        orderNumber: row.order_number,
        priority: row.priority,
        patientName: fullName(row.first_name, row.last_name),
        patientCode: row.patient_code,
      })),
    };
  }

  /**
   * The verification queue (docs/PHASES.md §25, Phase 11.5).
   *
   * Gated on `result:read` rather than `result:verify`: a section is
   * computed only if the caller could open the screen it links to, and the
   * screen behind this figure is the worklist, which takes `result:read`.
   * A technician seeing how much of their own work is waiting on a
   * verifier is the point, not a leak.
   *
   * "Oldest" is by when the earliest value on the line was stated, which
   * is `result_versions`' first row for it rather than `results.created_at`
   * — a row is created the moment a draft is saved, and a draft that sat
   * on a bench for a day says nothing about how long a verifier has been
   * holding anything.
   */
  private async resultsSection(
    context: TenantContext,
    branchIds: readonly string[],
  ): Promise<ResultsSection> {
    const scope = (builder: SelectQueryBuilder<OrderItem>) =>
      builder
        .innerJoin("item.order", "order")
        .andWhere("order.branchId IN (:...branchIds)", { branchIds })
        .andWhere("order.status <> 'CANCELLED'")
        .andWhere(AWAITING_VERIFICATION);

    const awaitingVerification = await scope(
      this.repositories.for(OrderItem, context).createQueryBuilder("item"),
    ).getCount();

    if (awaitingVerification === 0) return { awaitingVerification: 0, oldestAwaiting: [] };

    const oldestAwaiting = await scope(
      this.repositories.for(OrderItem, context).createQueryBuilder("item"),
    )
      .leftJoin("item.test", "test")
      .leftJoin(
        "departments",
        "department",
        `"department"."id" = "test"."department_id"` +
          ` AND "department"."tenant_id" = "test"."tenant_id"`,
      )
      .leftJoin("order.patient", "patient")
      .select(`"item"."id"`, "order_item_id")
      .addSelect(`"order"."id"`, "order_id")
      .addSelect(`"order"."order_number"`, "order_number")
      .addSelect(`"order"."priority"`, "priority")
      .addSelect(`"test"."name"`, "test_name")
      .addSelect(`"department"."name"`, "department_name")
      .addSelect(SUBMITTED_AT, "submitted_at")
      .addSelect(`"patient"."first_name"`, "first_name")
      .addSelect(`"patient"."last_name"`, "last_name")
      .addSelect(`"patient"."patient_code"`, "patient_code")
      // Oldest first, and STAT ahead of the rest — the order a verifier
      // works in, and the opposite of every list screen.
      .orderBy(`CASE "order"."priority" WHEN 'STAT' THEN 0 WHEN 'URGENT' THEN 1 ELSE 2 END`, "ASC")
      .addOrderBy(SUBMITTED_AT, "ASC", "NULLS LAST")
      .addOrderBy(`"item"."id"`, "ASC")
      .limit(ATTENTION_ROWS)
      .getRawMany<RawAwaiting>();

    return {
      awaitingVerification,
      oldestAwaiting: oldestAwaiting.map((row) => ({
        orderItemId: row.order_item_id,
        orderId: row.order_id,
        orderNumber: row.order_number,
        priority: row.priority,
        testName: row.test_name,
        departmentName: row.department_name,
        submittedAt: row.submitted_at,
        patientName: fullName(row.first_name, row.last_name),
        patientCode: row.patient_code,
      })),
    };
  }

  /**
   * Reports waiting to go out (docs/PHASES.md §25, Phase 12.2).
   *
   * Gated on `report:read`, the permission for the screen it links to.
   * "Oldest" is by when the current version was generated — how long the
   * document has been sitting finished, which is what a supervisor is
   * chasing, rather than when the order was placed.
   */
  private async reportsSection(
    context: TenantContext,
    branchIds: readonly string[],
  ): Promise<ReportsSection> {
    const scope = (builder: SelectQueryBuilder<Report>) =>
      builder
        .andWhere("report.branchId IN (:...branchIds)", { branchIds })
        .andWhere(AWAITING_RELEASE);

    const awaitingRelease = await scope(
      this.repositories.for(Report, context).createQueryBuilder("report"),
    ).getCount();

    if (awaitingRelease === 0) return { awaitingRelease: 0, oldestAwaiting: [] };

    const oldestAwaiting = await scope(
      this.repositories.for(Report, context).createQueryBuilder("report"),
    )
      .leftJoin("report.currentVersion", "version")
      .leftJoin("report.patient", "patient")
      .select(`"report"."id"`, "id")
      .addSelect(`"report"."report_number"`, "report_number")
      .addSelect(`"report"."status"`, "status")
      .addSelect(`"version"."generated_at"`, "generated_at")
      .addSelect(`"patient"."first_name"`, "first_name")
      .addSelect(`"patient"."last_name"`, "last_name")
      .addSelect(`"patient"."patient_code"`, "patient_code")
      // An amended report first: the patient is holding something the
      // laboratory has superseded, which is worse than one they have not
      // been sent at all.
      .orderBy(`CASE "report"."status" WHEN 'AMENDED' THEN 0 ELSE 1 END`, "ASC")
      .addOrderBy(`"version"."generated_at"`, "ASC", "NULLS LAST")
      .addOrderBy(`"report"."report_number"`, "ASC")
      .limit(ATTENTION_ROWS)
      .getRawMany<RawReport>();

    return {
      awaitingRelease,
      oldestAwaiting: oldestAwaiting.map((row) => ({
        id: row.id,
        reportNumber: row.report_number,
        status: row.status,
        generatedAt: row.generated_at,
        patientName: fullName(row.first_name, row.last_name),
        patientCode: row.patient_code,
      })),
    };
  }

  private async billingSection(
    context: TenantContext,
    branchIds: readonly string[],
  ): Promise<BillingSection> {
    const scope = (builder: SelectQueryBuilder<Invoice>) =>
      builder
        .andWhere("invoice.branchId IN (:...branchIds)", { branchIds })
        .andWhere("invoice.status IN ('ISSUED', 'PARTIALLY_PAID')");

    const totals = await scope(
      this.repositories.for(Invoice, context).createQueryBuilder("invoice"),
    )
      // Adding these up in JavaScript would round them through a double,
      // which the financial rules forbid outright (docs/DATABASE.md §2,
      // docs/PHASES.md §15).
      // The pg driver hands NUMERIC back as text precisely so nothing
      // rounds it through a double, so no cast to text is needed. The cast
      // to a fixed scale is: it makes an empty ledger read "0.00" rather
      // than "0" beside every other figure's two decimal places.
      .select(`CAST(COALESCE(SUM("invoice"."balance_amount"), 0) AS numeric(12,2))`, "outstanding")
      .addSelect("count(*)", "unpaidCount")
      .getRawOne<{ outstanding: string; unpaidCount: string }>();

    const unpaid = await scope(
      this.repositories.for(Invoice, context).createQueryBuilder("invoice"),
    )
      .leftJoin("invoice.order", "order")
      .leftJoin("order.patient", "patient")
      .select(`"invoice"."id"`, "id")
      .addSelect(`"invoice"."invoice_number"`, "invoice_number")
      .addSelect(`"invoice"."balance_amount"`, "balance_amount")
      .addSelect(`"invoice"."total"`, "total")
      .addSelect(`"invoice"."status"`, "status")
      .addSelect(`"invoice"."created_at"`, "created_at")
      .addSelect(`"patient"."first_name"`, "first_name")
      .addSelect(`"patient"."last_name"`, "last_name")
      .addSelect(`"patient"."patient_code"`, "patient_code")
      .orderBy(`"invoice"."created_at"`, "ASC")
      .limit(ATTENTION_ROWS)
      .getRawMany<RawInvoice>();

    const recent = context.permissions.has("payment:read")
      ? await this.repositories
          .for(Payment, context)
          .createQueryBuilder("payment")
          .innerJoin("payment.invoice", "invoice")
          .leftJoin("invoice.order", "order")
          .leftJoin("order.patient", "patient")
          .select(`"payment"."id"`, "id")
          .addSelect(`"payment"."payment_number"`, "payment_number")
          .addSelect(`"payment"."amount"`, "amount")
          .addSelect(`"payment"."method"`, "method")
          .addSelect(`"payment"."status"`, "status")
          .addSelect(`"payment"."paid_at"`, "paid_at")
          .addSelect(`"invoice"."id"`, "invoice_id")
          .addSelect(`"invoice"."invoice_number"`, "invoice_number")
          .addSelect(`"patient"."first_name"`, "first_name")
          .addSelect(`"patient"."last_name"`, "last_name")
          .addSelect(`"patient"."patient_code"`, "patient_code")
          .andWhere("payment.branchId IN (:...branchIds)", { branchIds })
          .orderBy(`"payment"."paid_at"`, "DESC")
          .addOrderBy(`"payment"."id"`, "DESC")
          .limit(ATTENTION_ROWS)
          .getRawMany<RawPayment>()
      : undefined;

    return {
      outstanding: totals?.outstanding ?? "0.00",
      unpaidCount: Number(totals?.unpaidCount ?? 0),
      unpaid: unpaid.map((row) => ({
        id: row.id,
        invoiceNumber: row.invoice_number,
        balanceAmount: row.balance_amount,
        total: row.total,
        status: row.status,
        createdAt: row.created_at,
        patientName: fullName(row.first_name, row.last_name),
        patientCode: row.patient_code,
      })),
      ...(recent === undefined
        ? {}
        : {
            recentPayments: recent.map((row) => ({
              id: row.id,
              paymentNumber: row.payment_number,
              amount: row.amount,
              method: row.method,
              status: row.status,
              paidAt: row.paid_at,
              invoiceId: row.invoice_id,
              invoiceNumber: row.invoice_number,
              patientName: fullName(row.first_name, row.last_name),
              patientCode: row.patient_code,
            })),
          }),
    };
  }
}

/** Raw rows, named as PostgreSQL returns them. */
interface RawPatient {
  first_name: string | null;
  last_name: string | null;
  patient_code: string | null;
}

interface RawOrder extends RawPatient {
  id: string;
  order_number: string;
  priority: string;
  status: string;
  created_at: Date;
}

interface RawSample extends RawPatient {
  id: string;
  barcode: string;
  created_at: Date;
  sample_type_name: string | null;
  order_number: string | null;
  priority: string | null;
}

interface RawAwaiting extends RawPatient {
  order_item_id: string;
  order_id: string;
  order_number: string;
  priority: string;
  test_name: string | null;
  department_name: string | null;
  submitted_at: Date | null;
}

interface RawReport extends RawPatient {
  id: string;
  report_number: string;
  status: string;
  generated_at: Date | null;
}

interface RawInvoice extends RawPatient {
  id: string;
  invoice_number: string;
  balance_amount: string;
  total: string;
  status: string;
  created_at: Date;
}

interface RawPayment extends RawPatient {
  id: string;
  payment_number: string;
  amount: string;
  method: string;
  status: string;
  paid_at: Date;
  invoice_id: string;
  invoice_number: string;
}

/**
 * A patient's name for a one-line reference.
 *
 * `last_name` is nullable on purpose — a great many people are recorded
 * under a single name (see the migrations README) — so this joins what is
 * there rather than assuming two parts.
 */
function fullName(first: string | null, last: string | null): string | null {
  const parts = [first, last].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" ") : null;
}
