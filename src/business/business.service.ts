import { Injectable } from "@nestjs/common";
import type { SelectQueryBuilder } from "typeorm";

import { Invoice } from "../billing/entities/invoice.entity.js";
import { Branch } from "../branch/entities/branch.entity.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import type { ExpenseCategory, PaymentMethod } from "../database/entities/status.js";
import { Department } from "../master-data/entities/department.entity.js";
import { OrderItem } from "../orders/entities/order-item.entity.js";
import type { Order } from "../orders/entities/order.entity.js";
import { OrdersService } from "../orders/orders.service.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { User } from "../users/entities/user.entity.js";
import { bucketStarts, dayBefore, granularityFor, spanDays } from "./periods.js";
import type { Granularity } from "./periods.js";
import type { BusinessQueryDto, ReferralQueryDto } from "./dto/business.dto.js";

/** Money in and out. `spent` and `net` are absent without `expense:read`. */
export interface Takings {
  cases: number;
  billed: string;
  received: string;
  spent?: string;
  net?: string;
}

export interface DailyBusiness {
  totals: Takings;
  /** Days on which something happened, newest first. */
  days: (Takings & { day: string })[];
  methods: { method: PaymentMethod; count: number; amount: string }[];
  /** Who took the money, for handing over a till. */
  collectors: { name: string | null; count: number; amount: string }[];
  categories?: { category: ExpenseCategory; count: number; amount: string }[];
}

/** Percent against the period before, or null where that was nothing. */
export type Change = Record<"cases" | "billed" | "received" | "spent" | "net", string | null>;

export interface BusinessAnalysis {
  by: Granularity;
  totals: Takings;
  /** Null for an open-ended period, which has none before it. */
  previous: { from: string; to: string; totals: Takings; change: Partial<Change> } | null;
  trend: (Takings & { start: string })[];
  patients: { total: number; new: number } | null;
  tests: Ranked[];
  departments: Ranked[];
  packages: Ranked[];
  branches: (Takings & { id: string; name: string })[];
}

interface Ranked {
  name: string;
  count: number;
  value: string;
}

export interface ReferralRow {
  /** Null is a patient who came by themselves. */
  doctor: { id: string; name: string; phone: string | null } | null;
  cases: number;
  patients: number;
  billed: string;
  received: string;
  due: string;
  /** Percent of everything billed in the period. */
  share: string;
  lastCaseAt: Date;
}

export interface ReferralSummary {
  doctors: number;
  cases: number;
  referredCases: number;
  billed: string;
  referredBilled: string;
  received: string;
  due: string;
}

const TOP = 10;

/** `sum` over NUMERIC, never null, always two places. */
const money = (expression: string): string => `round(coalesce(sum(${expression}), 0), 2)`;

type Money = Omit<Takings, "cases"> & { cases: string };

/**
 * How the laboratory is doing (docs/API.md §23.2,
 * docs/UI_IMPLEMENTATION_PLAN.md §AZ).
 *
 * Reads only. Every amount is added up by PostgreSQL over NUMERIC and leaves
 * as a string; the percentages are worked out there too.
 */
@Injectable()
export class BusinessService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly orders: OrdersService,
  ) {}

  async daily(context: TenantContext, query: BusinessQueryDto): Promise<DailyBusiness> {
    const spending = context.permissions.has("expense:read");
    const ledger = () => this.ledger(context, query);

    const [totals, days, methods, collectors, categories] = await Promise.all([
      this.takings(context, query),
      withTakings(ledger().select(`to_char("entry"."day", 'YYYY-MM-DD')`, "day"), spending)
        .groupBy(`"entry"."day"`)
        .orderBy(`"entry"."day"`, "DESC")
        .getRawMany<Money & { day: string }>(),
      ledger()
        .select(`"entry"."method"`, "method")
        .addSelect("count(*)", "count")
        .addSelect(money(`"entry"."received"`), "amount")
        .andWhere(`"entry"."kind" = 'PAYMENT'`)
        .groupBy(`"entry"."method"`)
        .orderBy("amount", "DESC")
        .getRawMany<{ method: PaymentMethod; count: string; amount: string }>(),
      ledger()
        .leftJoin(User, "taker", `"taker"."id" = "entry"."person"`)
        .select(`"taker"."name"`, "name")
        .addSelect("count(*)", "count")
        .addSelect(money(`"entry"."received"`), "amount")
        .andWhere(`"entry"."kind" = 'PAYMENT'`)
        .groupBy(`"entry"."person"`)
        .addGroupBy(`"taker"."name"`)
        .orderBy("amount", "DESC")
        .getRawMany<{ name: string | null; count: string; amount: string }>(),
      spending
        ? ledger()
            .select(`"entry"."category"`, "category")
            .addSelect("count(*)", "count")
            .addSelect(money(`"entry"."spent"`), "amount")
            .andWhere(`"entry"."kind" = 'EXPENSE'`)
            .groupBy(`"entry"."category"`)
            .orderBy("amount", "DESC")
            .getRawMany<{ category: ExpenseCategory; count: string; amount: string }>()
        : undefined,
    ]);

    return {
      totals,
      days: days.map(counted("cases")),
      methods: methods.map(counted("count")),
      collectors: collectors.map(counted("count")),
      ...(categories ? { categories: categories.map(counted("count")) } : {}),
    };
  }

  async analysis(context: TenantContext, query: BusinessQueryDto): Promise<BusinessAnalysis> {
    const spending = context.permissions.has("expense:read");
    const totals = this.takings(context, query);

    // An open end is closed at the first or last day anything happened, which
    // is what the trend is drawn over.
    const extent = await this.ledger(context, query)
      .select(`to_char(min("entry"."day"), 'YYYY-MM-DD')`, "first")
      .addSelect(`to_char(max("entry"."day"), 'YYYY-MM-DD')`, "last")
      .getRawOne<{ first: string | null; last: string | null }>();
    const from = query.from ?? extent?.first ?? null;
    const to = query.to ?? extent?.last ?? null;
    const by = from !== null && to !== null ? granularityFor(from, to) : "day";

    const start = `to_char(date_trunc('${by}', "entry"."day"), 'YYYY-MM-DD')`;
    const [points, previous, patients, tests, departments, packages, branches] = await Promise.all([
      withTakings(this.ledger(context, query).select(start, "start"), spending)
        .groupBy(start)
        .getRawMany<Money & { start: string }>(),
      this.previous(context, query),
      this.patients(context, query),
      this.sold(context, query, "test"),
      this.sold(context, query, "department"),
      this.sold(context, query, "package"),
      withTakings(
        this.ledger(context, query).select("branch.id", "id").addSelect("branch.name", "name"),
        spending,
      )
        .groupBy("branch.id")
        .addGroupBy("branch.name")
        .orderBy("billed", "DESC")
        .getRawMany<Money & { id: string; name: string }>(),
    ]);

    // A day with nothing on it is a zero on the chart, not a missing day.
    const known = new Map(points.map((point) => [point.start, counted("cases")(point)]));
    const trend =
      from === null || to === null
        ? []
        : bucketStarts(from, to, by).map(
            (bucket) => known.get(bucket) ?? { start: bucket, ...nothing(spending) },
          );

    return {
      by,
      totals: await totals,
      previous,
      trend,
      patients,
      tests,
      departments,
      packages,
      branches: branches.map(counted("cases")),
    };
  }

  /**
   * What each referring doctor's cases are worth.
   *
   * Goes through the cases list's own filters, so the cases counted here are
   * the ones that list shows for the same doctor and dates.
   */
  async referrals(
    context: TenantContext,
    query: ReferralQueryDto,
  ): Promise<Paginated<ReferralRow>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    if (context.authorizedBranchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    // Of everything billed, so searching for one doctor leaves their share be.
    const { billed: whole } = await this.referralSummary(context, { ...query, search: undefined });

    const builder = this.referredCases(context, query)
      .select("doctor.id", "id")
      .addSelect("doctor.name", "name")
      .addSelect("doctor.phone", "phone")
      .addSelect("count(*)", "cases")
      .addSelect("count(DISTINCT order.patientId)", "patients")
      .addSelect(money("bill.total"), "billed")
      .addSelect(money("bill.paidAmount"), "received")
      .addSelect(money("bill.balanceAmount"), "due")
      .addSelect(
        "coalesce(round(100 * sum(bill.total) / nullif(CAST(:whole AS numeric), 0), 1), 0)",
        "share",
      )
      .addSelect("max(order.createdAt)", "last")
      .setParameter("whole", whole)
      .groupBy("doctor.id")
      .addGroupBy("doctor.name")
      .addGroupBy("doctor.phone");

    if (query.sort === "CASES") builder.orderBy("cases", "DESC");
    else if (query.sort === "DUE") builder.orderBy("due", "DESC");
    else if (query.sort !== "NAME") builder.orderBy("billed", "DESC");

    const [rows, count] = await Promise.all([
      builder
        .addOrderBy("doctor.name", "ASC", "NULLS LAST")
        .addOrderBy("doctor.id", "ASC")
        .offset(skip)
        .limit(take)
        .getRawMany<{
          id: string | null;
          name: string;
          phone: string | null;
          cases: string;
          patients: string;
          billed: string;
          received: string;
          due: string;
          share: string;
          last: Date;
        }>(),
      this.referredCases(context, query)
        .select("count(DISTINCT coalesce(CAST(doctor.id AS text), ''))", "total")
        .getRawOne<{ total: string }>(),
    ]);

    return {
      rows: rows.map(({ id, name, phone, cases, patients, last, ...figures }) => ({
        doctor: id === null ? null : { id, name, phone },
        cases: Number(cases),
        patients: Number(patients),
        ...figures,
        lastCaseAt: last,
      })),
      meta: paginatedMeta(page, pageSize, Number(count?.total ?? 0)),
    };
  }

  async referralSummary(context: TenantContext, query: ReferralQueryDto): Promise<ReferralSummary> {
    const zero = "0.00";
    const empty: ReferralSummary = {
      doctors: 0,
      cases: 0,
      referredCases: 0,
      billed: zero,
      referredBilled: zero,
      received: zero,
      due: zero,
    };
    if (context.authorizedBranchIds.length === 0) return empty;

    const row = await this.referredCases(context, query)
      .select("count(DISTINCT doctor.id)", "doctors")
      .addSelect("count(*)", "cases")
      .addSelect("count(doctor.id)", "referredCases")
      .addSelect(money("bill.total"), "billed")
      .addSelect(
        "round(coalesce(sum(bill.total) FILTER (WHERE doctor.id IS NOT NULL), 0), 2)",
        "referredBilled",
      )
      .addSelect(money("bill.paidAmount"), "received")
      .addSelect(money("bill.balanceAmount"), "due")
      .getRawOne<Record<keyof ReferralSummary, string>>();

    if (!row) return empty;
    return {
      ...row,
      doctors: Number(row.doctors),
      cases: Number(row.cases),
      referredCases: Number(row.referredCases),
    };
  }

  /** Cases that were not cancelled, with their doctor and standing bill. */
  private referredCases(
    context: TenantContext,
    query: ReferralQueryDto,
  ): SelectQueryBuilder<Order> {
    const builder = this.orders
      .listQuery(context, {
        branchId: query.branchId,
        from: query.from,
        to: query.to,
        status: "LIVE",
      })
      .leftJoin(
        Invoice,
        "bill",
        "bill.orderId = order.id AND bill.tenantId = order.tenantId AND bill.status <> 'CANCELLED'",
      );
    if (query.search) {
      builder.andWhere("doctor.name ILIKE :doctorSearch", {
        doctorSearch: `%${query.search.trim().replace(/\s+/g, " ")}%`,
      });
    }
    return builder;
  }

  private async takings(context: TenantContext, query: BusinessQueryDto): Promise<Takings> {
    const spending = context.permissions.has("expense:read");
    const row = await withTakings(
      this.ledger(context, query).select([]),
      spending,
    ).getRawOne<Money>();
    return row ? counted("cases")(row) : nothing(spending);
  }

  /** The same number of days immediately before, and the change since. */
  private async previous(
    context: TenantContext,
    query: BusinessQueryDto,
  ): Promise<BusinessAnalysis["previous"]> {
    const { from, to } = query;
    if (from === undefined || to === undefined || from > to) return null;

    const spending = context.permissions.has("expense:read");
    const end = dayBefore(from, 1);
    const start = dayBefore(from, spanDays(from, to));

    const builder = this.ledger(context, { ...query, from: start }).setParameter("cut", from);
    const measures = {
      cases: `"entry"."cases"`,
      billed: `"entry"."billed"`,
      received: `"entry"."received"`,
      ...(spending
        ? { spent: `"entry"."spent"`, net: `"entry"."received" - "entry"."spent"` }
        : {}),
    };

    builder.select("1", "one");
    for (const [name, expression] of Object.entries(measures)) {
      const before = `coalesce(sum(${expression}) FILTER (WHERE "entry"."day" < CAST(:cut AS date)), 0)`;
      const now = `coalesce(sum(${expression}) FILTER (WHERE "entry"."day" >= CAST(:cut AS date)), 0)`;
      builder.addSelect(name === "cases" ? before : `round(${before}, 2)`, name);
      // `abs`, so that a loss becoming a profit reads as a rise.
      builder.addSelect(
        `round(100.0 * (${now} - ${before}) / nullif(abs(${before}), 0), 1)`,
        `${name}Change`,
      );
    }
    const row = await builder.getRawOne<Record<string, string | null>>();
    if (!row) return null;

    const names = Object.keys(measures) as (keyof Change)[];
    const totals = Object.fromEntries(
      names.map((name) => [name, name === "cases" ? Number(row[name]) : row[name]]),
    ) as unknown as Takings;
    const change = Object.fromEntries(
      names.map((name) => [name, row[`${name}Change`] ?? null]),
    ) as Partial<Change>;
    return { from: start, to: end, totals, change };
  }

  /** How many people came, and how many of them had never come before. */
  private async patients(
    context: TenantContext,
    query: BusinessQueryDto,
  ): Promise<BusinessAnalysis["patients"]> {
    if (context.authorizedBranchIds.length === 0) return { total: 0, new: 0 };
    // With no first day, nobody can have come before it.
    if (query.from === undefined) return null;

    const row = await this.orders
      .listQuery(context, { ...query, status: "LIVE" })
      .select("count(DISTINCT order.patientId)", "total")
      .addSelect(
        `count(DISTINCT order.patientId) FILTER (WHERE NOT EXISTS (
           SELECT 1 FROM "orders" earlier
            WHERE earlier."patient_id" = "order"."patient_id"
              AND earlier."tenant_id" = "order"."tenant_id"
              AND earlier."status" <> 'CANCELLED'
              AND earlier."created_at" < CAST(:from AS date)))`,
        "new",
      )
      .getRawOne<{ total: string; new: string }>();
    return { total: Number(row?.total ?? 0), new: Number(row?.new ?? 0) };
  }

  /**
   * What was ordered, most valuable first.
   *
   * A test inside a package carries no price of its own, so it is counted
   * under tests and its money is under the package.
   */
  private async sold(
    context: TenantContext,
    query: BusinessQueryDto,
    what: "test" | "department" | "package",
  ): Promise<Ranked[]> {
    if (context.authorizedBranchIds.length === 0) return [];

    const builder = this.repositories
      .for(OrderItem, context)
      .createQueryBuilder("item")
      .innerJoin("item.order", "order", "order.status <> 'CANCELLED'")
      .andWhere("item.status <> 'CANCELLED'")
      .andWhere("order.branchId IN (:...branchIds)", { branchIds: branchesOf(context, query) });
    if (query.from) builder.andWhere("order.createdAt >= CAST(:from AS date)", query);
    if (query.to) {
      builder.andWhere("order.createdAt < (CAST(:to AS date) + interval '1 day')", query);
    }

    let key = "test.id";
    let name = "test.name";
    if (what === "package") {
      builder.innerJoin("item.package", "package").andWhere("item.testId IS NULL");
      key = "package.id";
      name = "package.name";
    } else {
      builder.leftJoin("item.test", "test");
      if (what === "test") builder.andWhere("item.testId IS NOT NULL");
      else {
        builder.leftJoin(
          Department,
          "department",
          "department.id = test.departmentId AND department.tenantId = test.tenantId",
        );
        key = "department.id";
        name = "coalesce(department.name, 'Packages')";
      }
    }

    const rows = await builder
      .select(name, "name")
      .addSelect("count(*)", "count")
      .addSelect(money("item.netAmount"), "value")
      .groupBy(key)
      .addGroupBy(name)
      .orderBy("value", "DESC")
      .addOrderBy("count", "DESC")
      .addOrderBy(name, "ASC")
      .limit(TOP)
      .getRawMany<{ name: string; count: string; value: string }>();
    return rows.map(counted("count"));
  }

  /**
   * Every case, bill, payment and expense in the period, one row each, with
   * the day it belongs to.
   *
   * Based on `branches` so that the tenant predicate is the repository's; each
   * arm repeats it, which lets PostgreSQL use the arm's own index.
   */
  private ledger(context: TenantContext, query: BusinessQueryDto): SelectQueryBuilder<Branch> {
    const within = (column: string): string =>
      (query.from ? ` AND ${column} >= CAST(:from AS date)` : "") +
      (query.to ? ` AND ${column} < (CAST(:to AS date) + interval '1 day')` : "");
    const arm = (
      kind: string,
      table: string,
      at: string,
      condition: string,
      figures: Partial<Record<"cases" | "billed" | "received" | "spent", string>>,
      extra: Partial<Record<"method" | "category" | "person", string>> = {},
    ): string => `
      SELECT x."tenant_id", x."branch_id", CAST(x."${at}" AS date) AS "day", '${kind}' AS "kind",
             ${figures.cases ?? "0"} AS "cases",
             CAST(${figures.billed ?? "0"} AS numeric) AS "billed",
             CAST(${figures.received ?? "0"} AS numeric) AS "received",
             CAST(${figures.spent ?? "0"} AS numeric) AS "spent",
             CAST(${extra.method ?? "NULL"} AS text) AS "method",
             CAST(${extra.category ?? "NULL"} AS text) AS "category",
             CAST(${extra.person ?? "NULL"} AS uuid) AS "person"
        FROM "${table}" x
       WHERE x."tenant_id" = :__tenantId AND ${condition}${within(`x."${at}"`)}`;

    const arms = [
      arm("CASE", "orders", "created_at", `x."status" <> 'CANCELLED'`, { cases: "1" }),
      arm("BILL", "invoices", "created_at", `x."status" <> 'CANCELLED'`, { billed: `x."total"` }),
      arm(
        "PAYMENT",
        "payments",
        "paid_at",
        `x."status" = 'COMPLETED'`,
        { received: `x."amount"` },
        { method: `x."method"`, person: `x."created_by"` },
      ),
    ];
    // Not read at all without the grant, rather than read and left out.
    if (context.permissions.has("expense:read")) {
      arms.push(
        arm(
          "EXPENSE",
          "expenses",
          "expense_date",
          `x."status" = 'RECORDED'`,
          { spent: `x."amount"` },
          { category: `x."category"` },
        ),
      );
    }

    const builder = this.repositories
      .for(Branch, context)
      .createQueryBuilder("branch")
      .innerJoin(
        `(${arms.join(" UNION ALL ")})`,
        "entry",
        `"entry"."tenant_id" = "branch"."tenant_id" AND "entry"."branch_id" = "branch"."id"`,
        { from: query.from, to: query.to },
      );

    const branchIds = branchesOf(context, query);
    // `IN ()` is not SQL, and no branches is no figures.
    return branchIds.length === 0
      ? builder.andWhere("false")
      : builder.andWhere("branch.id IN (:...branchIds)", { branchIds });
  }
}

/** Narrowed within the grant, never beyond it. */
function branchesOf(context: TenantContext, query: BusinessQueryDto): string[] {
  return context.authorizedBranchIds.filter(
    (id) => query.branchId === undefined || id === query.branchId,
  );
}

function withTakings(
  builder: SelectQueryBuilder<Branch>,
  spending: boolean,
): SelectQueryBuilder<Branch> {
  builder
    .addSelect(`coalesce(sum("entry"."cases"), 0)`, "cases")
    .addSelect(money(`"entry"."billed"`), "billed")
    .addSelect(money(`"entry"."received"`), "received");
  if (spending) {
    builder
      .addSelect(money(`"entry"."spent"`), "spent")
      .addSelect(money(`"entry"."received" - "entry"."spent"`), "net");
  }
  return builder;
}

const nothing = (spending: boolean): Takings => ({
  cases: 0,
  billed: "0.00",
  received: "0.00",
  ...(spending ? { spent: "0.00", net: "0.00" } : {}),
});

/** PostgreSQL's counts arrive as text. Amounts stay as text. */
const counted =
  <K extends string>(key: K) =>
  <T extends Record<K, string>>(row: T): Omit<T, K> & Record<K, number> => ({
    ...row,
    [key]: Number(row[key]),
  });
