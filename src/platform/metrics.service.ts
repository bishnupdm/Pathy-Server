import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

import type { OperatorPermission } from "./operator-access.js";
import type { Operator } from "./operators.service.js";

export interface MetricMonth {
  /** "2026-12", in India. */
  month: string;
  /** Laboratories made in it. */
  joined: number;
  /** Paying when it ended, or now. This is last month's, plus `started`, less `left`. */
  paying: number;
  started: number;
  left: number;
  /** What the paying ones pay for a month, before tax. A year's price is spread over it. */
  income: string;
  /** Money that came in, with tax. */
  received: string;
  /** Trials that ran out in it, and how many of those laboratories have ever paid. */
  trialsEnded: number;
  trialsPaid: number;
}

/** Why somebody should telephone them, the most pressing first. */
export type CallReason =
  "LEAVING" | "LATE" | "TRIAL_OVER" | "TRIAL_ENDING" | "NOT_STARTED" | "QUIET";

export interface Metrics {
  /** Null until billing is started: before that nobody can pay. */
  billingStartedAt: Date | null;
  now: { waiting: number; open: number; trial: number; late: number; stopped: number };
  /** The last twelve, the oldest first. The last of them is not over yet. */
  months: MetricMonth[];
  calls: {
    id: string;
    code: string;
    name: string;
    ownerName: string | null;
    ownerPhone: string | null;
    why: CallReason;
    /** The day it ends, ended, or last happened. */
    at: Date;
  }[];
  /** When the hourly work was last done. Null when it never was. */
  jobsRanAt: Date | null;
}

const MONTH = (time: string) => `date_trunc('month', ${time} AT TIME ZONE 'Asia/Kolkata')`;

/**
 * Twelve months of who was paying.
 *
 * Read off what was paid for, not off a figure written down each month, so a
 * month cannot be missed and a correction changes the past as well.
 */
const MONTHS = `
WITH "ends" AS (
  SELECT m AS "month", least((m + interval '1 month') AT TIME ZONE 'Asia/Kolkata', now()) AS "at"
    FROM generate_series(${MONTH("now()")} - interval '12 months', ${MONTH("now()")},
                         interval '1 month') AS m
),
"invoiced" AS (
  SELECT "tenant_id", min("period_starts_at") AS "first",
         (array_agg("period_ends_at" ORDER BY "period_starts_at" DESC))[1] AS "last"
    FROM "platform_invoices" WHERE "status" = 'PAID' GROUP BY "tenant_id"
),
-- Every stretch of time that was paid for. One agreed by hand has no invoice,
-- so it is read off the agreement: before the first invoice and after the last.
"stretches" AS (
  SELECT "tenant_id", "period_starts_at" AS "from", "period_ends_at" AS "until",
         "price", "billing_cycle"
    FROM "platform_invoices" WHERE "status" = 'PAID'
  UNION ALL
  SELECT s."tenant_id", s."created_at", coalesce(i."first", s."paid_until"),
         s."price", s."billing_cycle"
    FROM "subscriptions" s LEFT JOIN "invoiced" i USING ("tenant_id")
   WHERE i."first" IS NULL OR i."first" > s."created_at"
  UNION ALL
  SELECT s."tenant_id", i."last", s."paid_until", s."price", s."billing_cycle"
    FROM "subscriptions" s JOIN "invoiced" i USING ("tenant_id")
   WHERE s."paid_until" > i."last"
),
-- Each runs through its days of grace, so paying a little late is not leaving,
-- and stops where the next begins, so a bigger plan replaces the smaller one.
"covered" AS (
  SELECT x."tenant_id", x."from",
         x."price" / CASE x."billing_cycle" WHEN 'YEARLY' THEN 12 ELSE 1 END AS "monthly",
         least(x."until" + CASE WHEN s."cancelled_at" IS NULL
                                THEN make_interval(days => p."grace_days") ELSE interval '0' END,
               lead(x."from") OVER (PARTITION BY x."tenant_id" ORDER BY x."from"),
               c."closed_at") AS "until"
    FROM "stretches" x CROSS JOIN "platform_settings" p
    LEFT JOIN "subscriptions" s USING ("tenant_id")
    LEFT JOIN "laboratory_closures" c USING ("tenant_id")
   WHERE x."price" > 0
),
"paying" AS (
  SELECT e."month", x."tenant_id", x."monthly" FROM "ends" e
    JOIN "covered" x ON x."from" < e."at" AND x."until" >= e."at"
),
"trials" AS (
  SELECT ${MONTH(`greatest(t."trial_ends_at", p."billing_started_at")`)} AS "month",
         EXISTS (SELECT 1 FROM "covered" x WHERE x."tenant_id" = t."id") AS "paid"
    FROM "tenants" t CROSS JOIN "platform_settings" p
   WHERE t."trial_ends_at" <= now()
)
SELECT to_char(e."month", 'YYYY-MM') AS "month",
       (SELECT count(*)::int FROM "tenants" t
         WHERE t."status" <> 'MASTER' AND ${MONTH(`t."created_at"`)} = e."month")
         AS "joined",
       (SELECT count(*)::int FROM "paying" p WHERE p."month" = e."month") AS "paying",
       (SELECT count(*)::int FROM "paying" p WHERE p."month" = e."month" AND NOT EXISTS (
          SELECT 1 FROM "paying" q WHERE q."tenant_id" = p."tenant_id"
             AND q."month" = e."month" - interval '1 month')) AS "started",
       (SELECT count(*)::int FROM "paying" q
         WHERE q."month" = e."month" - interval '1 month' AND NOT EXISTS (
          SELECT 1 FROM "paying" p WHERE p."tenant_id" = q."tenant_id"
             AND p."month" = e."month")) AS "left",
       (SELECT coalesce(sum(p."monthly"), 0)::numeric(14,2)::text FROM "paying" p
         WHERE p."month" = e."month") AS "income",
       (SELECT coalesce(sum(i."total"), 0)::numeric(14,2)::text FROM "platform_invoices" i
         WHERE i."status" = 'PAID' AND ${MONTH(`i."paid_at"`)} = e."month") AS "received",
       (SELECT count(*)::int FROM "trials" t WHERE t."month" = e."month") AS "trialsEnded",
       (SELECT count(*)::int FROM "trials" t WHERE t."month" = e."month" AND t."paid")
         AS "trialsPaid"
  FROM "ends" e WHERE e."month" > ${MONTH("now()")} - interval '12 months' ORDER BY e."month"`;

const NOW = `
  SELECT count(*) FILTER (WHERE t."status" = 'PENDING')::int AS "waiting",
         count(*) FILTER (WHERE t."status" = 'ACTIVE')::int AS "open",
         count(*) FILTER (WHERE t."status" = 'ACTIVE' AND b."stage" = 'TRIAL')::int AS "trial",
         count(*) FILTER (WHERE t."status" = 'ACTIVE' AND b."stage" = 'DUE')::int AS "late",
         count(*) FILTER (WHERE t."status" = 'ACTIVE' AND b."stage" = 'RESTRICTED')::int
           AS "stopped"
    FROM "tenants" t JOIN "laboratory_billing" b ON b."tenant_id" = t."id"`;

const CALLS = `
  SELECT t."id", t."code", t."name", u."name" AS "ownerName", u."phone" AS "ownerPhone",
         w."why", w."at"
    FROM "tenants" t
    JOIN "laboratory_billing" b ON b."tenant_id" = t."id"
    LEFT JOIN "laboratory_closures" c ON c."tenant_id" = t."id"
    LEFT JOIN "tenant_memberships" m ON m."tenant_id" = t."id" AND m."is_owner"
    LEFT JOIN "users" u ON u."id" = m."user_id"
    CROSS JOIN LATERAL (
      SELECT max(o."created_at") AS "last" FROM "orders" o WHERE o."tenant_id" = t."id"
    ) o
    CROSS JOIN LATERAL (
      SELECT 1 AS "rank", 'LEAVING' AS "why", coalesce(c."closes_at", b."covered_until") AS "at"
       WHERE c."closes_at" IS NOT NULL
          OR (b."cancelled_at" IS NOT NULL AND b."covered_until" > now())
      UNION ALL
      SELECT CASE WHEN b."plan_id" IS NULL THEN 3 ELSE 2 END,
             CASE WHEN b."plan_id" IS NULL THEN 'TRIAL_OVER' ELSE 'LATE' END, b."covered_until"
       WHERE b."stage" IN ('DUE', 'RESTRICTED') AND b."cancelled_at" IS NULL
      UNION ALL
      SELECT 4, 'TRIAL_ENDING', b."covered_until"
       WHERE b."stage" = 'TRIAL' AND b."billing_started_at" IS NOT NULL
         AND b."covered_until" < now() + interval '7 days'
      UNION ALL
      SELECT 5, 'NOT_STARTED', t."created_at"
       WHERE o."last" IS NULL AND t."created_at" < now() - interval '3 days'
         AND b."stage" <> 'RESTRICTED'
      UNION ALL
      SELECT 6, 'QUIET', o."last"
       WHERE o."last" < now() - interval '7 days' AND b."stage" <> 'RESTRICTED'
      ORDER BY 1 LIMIT 1
    ) w
   WHERE t."status" = 'ACTIVE' ORDER BY w."rank", w."at" LIMIT 50`;

/**
 * How the business is doing (docs/SAAS_PLAN.md §8).
 *
 * Counts, money the laboratories pay **us**, and whom to telephone. What a
 * laboratory charges its patients is its own affair and is never read here.
 */
@Injectable()
export class MetricsService {
  constructor(private readonly dataSource: DataSource) {}

  async read(): Promise<Metrics> {
    const [months, [now], calls, [state]] = await Promise.all([
      this.dataSource.query<MetricMonth[]>(MONTHS),
      this.dataSource.query<Metrics["now"][]>(NOW),
      this.dataSource.query<Metrics["calls"]>(CALLS),
      this.dataSource.query<Pick<Metrics, "billingStartedAt" | "jobsRanAt">[]>(
        `SELECT "billing_started_at" AS "billingStartedAt",
                (SELECT min("last_ok_at") FROM "platform_jobs") AS "jobsRanAt"
           FROM "platform_settings"`,
      ),
    ]);
    if (!now || !state) throw new Error("The platform's settings are missing.");
    return { ...state, now, months, calls };
  }

  /** How many of each wait for somebody. The three an operator can do something about. */
  async waiting(may: readonly OperatorPermission[]): Promise<Waiting> {
    const [row] = await this.dataSource.query<Required<Waiting>[]>(
      `SELECT (SELECT count(*)::int FROM "tenants" WHERE "status" = 'PENDING') AS "laboratories",
              (SELECT count(*)::int FROM "support_tickets" WHERE "resolved_at" IS NULL)
                AS "tickets",
              (SELECT count(*)::int FROM "server_errors" WHERE "resolved_at" IS NULL) AS "errors"`,
    );
    if (!row) return {};
    return {
      ...(may.includes("laboratories:view") ? { laboratories: row.laboratories } : {}),
      ...(may.includes("tickets:view") ? { tickets: row.tickets } : {}),
      ...(may.includes("errors:view") ? { errors: row.errors } : {}),
    };
  }
}

export interface Waiting {
  laboratories?: number;
  tickets?: number;
  errors?: number;
}

/** A figure somebody may not see is left out, never zero. */
export function forEyesOf({ permissions }: Operator, metrics: Metrics) {
  const { months, calls, now, ...rest } = metrics;
  const laboratories = permissions.includes("laboratories:view");
  const billing = permissions.includes("billing:view");
  return {
    ...rest,
    ...(laboratories ? { now, calls } : {}),
    months: months.map(({ month, joined, ...money }) => ({
      month,
      ...(laboratories ? { joined } : {}),
      ...(billing ? money : {}),
    })),
  };
}
