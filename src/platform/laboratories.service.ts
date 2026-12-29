import { ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { THIS_MONTH } from "../common/features/plan-limits.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { writeLetter } from "../common/mail/letter.js";
import { MailService } from "../common/mail/mail.service.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import type { TenantStatus } from "../database/entities/status.js";
import type { Stage } from "./billing/plan-view.service.js";
import type { LaboratoryQueryDto } from "./dto/platform.dto.js";
import { likeTerm, PlatformLogService } from "./platform-log.service.js";
import type { Actor, PlatformAction } from "./platform-log.service.js";
import { SignupsService } from "./signups.service.js";

export interface LaboratoryRow {
  id: string;
  code: string;
  name: string;
  status: TenantStatus;
  reportsIncluded: boolean;
  trialEndsAt: Date | null;
  /** Where it stands with paying (`laboratory_billing`). */
  stage: Stage;
  plan: string | null;
  coveredUntil: Date | null;
  createdAt: Date;
  ownerName: string | null;
  ownerEmail: string | null;
  ownerPhone: string | null;
  branches: number;
  members: number;
  casesThisMonth: number;
}

export interface LaboratoryUse {
  /** Cases registered in each of the last twelve months, the oldest first. */
  months: { month: string; cases: number }[];
  lastCaseAt: Date | null;
  /** The last time anybody signed in or saved something. */
  lastUsedAt: Date | null;
  storageBytes: string;
  /** In its test list. None, and it can be given the master list. */
  tests: number;
}

/**
 * The laboratories, as the operator sees them.
 *
 * The only queries in the system that look across laboratories on purpose, so
 * they return counts and the owner's contact and nothing else. A patient, a
 * result or a bill must never be added here (docs/SAAS_PLAN.md §2, 4).
 */
const ROWS = `
  SELECT t."id", t."code", t."name", t."status",
         t."reports_included" AS "reportsIncluded",
         t."trial_ends_at" AS "trialEndsAt",
         b."stage", p."name" AS "plan", b."covered_until" AS "coveredUntil",
         t."created_at" AS "createdAt",
         owner."name" AS "ownerName", owner."email" AS "ownerEmail", owner."phone" AS "ownerPhone",
         (SELECT count(*)::int FROM "branches" x
           WHERE x."tenant_id" = t."id" AND x."status" = 'ACTIVE') AS "branches",
         (SELECT count(*)::int FROM "tenant_memberships" m
           WHERE m."tenant_id" = t."id" AND m."status" = 'ACTIVE') AS "members",
         (SELECT count(*)::int FROM "orders" o
           WHERE o."tenant_id" = t."id"
             AND o."created_at" >= ${THIS_MONTH}) AS "casesThisMonth"
    FROM "tenants" t
    JOIN "laboratory_billing" b ON b."tenant_id" = t."id"
    LEFT JOIN "plans" p ON p."id" = b."plan_id"
    LEFT JOIN "tenant_memberships" om ON om."tenant_id" = t."id" AND om."is_owner"
    LEFT JOIN "users" owner ON owner."id" = om."user_id"
`;

const MATCHING = `
  WHERE ($1 = '' OR t."name" ILIKE $1 OR t."code" ILIKE $1 OR owner."name" ILIKE $1
         OR owner."email" ILIKE $1 OR owner."phone" ILIKE $1)
    AND ($2 = '' OR t."status" = $2) AND ($3 = '' OR b."stage" = $3)`;

const MONTH_NOW = `date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')`;

@Injectable()
export class LaboratoriesService {
  private readonly logger = new Logger(LaboratoriesService.name);
  private readonly webBaseUrl: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly signups: SignupsService,
    private readonly mail: MailService,
    private readonly log: PlatformLogService,
    config: ConfigService,
  ) {
    this.webBaseUrl = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).safety.webBaseUrl;
  }

  async list(query: LaboratoryQueryDto): Promise<Paginated<LaboratoryRow>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const asked = [likeTerm(query.search), query.status ?? "", query.stage ?? ""];

    const [rows, count] = await Promise.all([
      this.dataSource.query<LaboratoryRow[]>(
        `${ROWS} ${MATCHING}
          ORDER BY (t."status" = 'PENDING') DESC, t."created_at" DESC, t."id"
          LIMIT $4 OFFSET $5`,
        [...asked, take, skip],
      ),
      this.dataSource.query<{ total: number }[]>(
        `SELECT count(*)::int AS "total"
           FROM "tenants" t JOIN "laboratory_billing" b ON b."tenant_id" = t."id"
           LEFT JOIN "tenant_memberships" om ON om."tenant_id" = t."id" AND om."is_owner"
           LEFT JOIN "users" owner ON owner."id" = om."user_id"
          ${MATCHING}`,
        asked,
      ),
    ]);
    return { rows, meta: paginatedMeta(page, pageSize, count[0]?.total ?? 0) };
  }

  /** One of them, and how much it is used. Counts only, as above. */
  async read(id: string): Promise<LaboratoryRow & LaboratoryUse> {
    const [row, months, [use]] = await Promise.all([
      this.one(this.dataSource.manager, id),
      this.dataSource.query<LaboratoryUse["months"]>(
        `SELECT to_char(m, 'YYYY-MM') AS "month",
                (SELECT count(*)::int FROM "orders" o
                  WHERE o."tenant_id" = $1 AND o."created_at" >= m AT TIME ZONE 'Asia/Kolkata'
                    AND o."created_at" < (m + interval '1 month') AT TIME ZONE 'Asia/Kolkata')
                  AS "cases"
           FROM generate_series(${MONTH_NOW} - interval '11 months', ${MONTH_NOW},
                                interval '1 month') AS m ORDER BY m`,
        [id],
      ),
      this.dataSource.query<Omit<LaboratoryUse, "months">[]>(
        `SELECT (SELECT max("created_at") FROM "orders" WHERE "tenant_id" = $1) AS "lastCaseAt",
                (SELECT max("created_at") FROM "audit_logs"
                  WHERE "tenant_id" = $1 AND "action" NOT LIKE 'sign-in.%') AS "lastUsedAt",
                (SELECT coalesce(sum("size"), 0)::text FROM "files" WHERE "tenant_id" = $1)
                  AS "storageBytes",
                (SELECT count(*)::int FROM "tests" WHERE "tenant_id" = $1) AS "tests"`,
        [id],
      ),
    ]);
    if (!use) throw notFound();
    return { ...row, months, ...use };
  }

  async approve(actor: Actor, id: string): Promise<LaboratoryRow> {
    const row = await this.move(actor, id, ["PENDING"], "ACTIVE", "laboratory.approved");
    this.tellOwner(row);
    return row;
  }

  /** Also how a signup is turned down. Nothing is deleted. */
  suspend(actor: Actor, id: string, reason: string): Promise<LaboratoryRow> {
    return this.move(actor, id, ["ACTIVE", "PENDING"], "SUSPENDED", "laboratory.suspended", reason);
  }

  /** Also one that had closed, until its records are erased. */
  reopen(actor: Actor, id: string): Promise<LaboratoryRow> {
    return this.move(actor, id, ["SUSPENDED", "INACTIVE"], "ACTIVE", "laboratory.reopened");
  }

  async setReports(actor: Actor, id: string, included: boolean): Promise<LaboratoryRow> {
    return this.dataSource.transaction(async (manager) => {
      const before = await this.locked(manager, id);
      if (before.reportsIncluded !== included) {
        await manager.query(
          `UPDATE "tenants" SET "reports_included" = $2, "updated_at" = now() WHERE "id" = $1`,
          [id, included],
        );
        await this.log.record(manager, actor, included ? "reports.on" : "reports.off", {
          tenantId: id,
          subject: before.name,
        });
      }
      return this.one(manager, id);
    });
  }

  private async move(
    actor: Actor,
    id: string,
    from: readonly TenantStatus[],
    to: TenantStatus,
    action: PlatformAction,
    detail?: string,
  ): Promise<LaboratoryRow> {
    return this.dataSource.transaction(async (manager) => {
      const before = await this.locked(manager, id);
      if (!from.includes(before.status)) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: "Somebody already changed this laboratory. Reload the list.",
        });
      }
      if (to === "ACTIVE") {
        const erased = await manager.query<unknown[]>(
          `SELECT 1 FROM "laboratory_closures"
            WHERE "tenant_id" = $1 AND "erased_at" IS NOT NULL`,
          [id],
        );
        if (erased.length > 0) {
          throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: "Its records were erased, so there is nothing to open.",
          });
        }
        await manager.query(
          `DELETE FROM "laboratory_closures" WHERE "tenant_id" = $1 AND "closed_at" IS NOT NULL`,
          [id],
        );
      }
      // The trial starts the first time a signed-up laboratory can be used,
      // whether it was approved or turned down first and reopened later.
      const starts =
        to === "ACTIVE" && before.trialEndsAt === null && (await this.neverOpened(manager, id));
      await manager.query(
        `UPDATE "tenants"
            SET "status" = $2, "trial_ends_at" = coalesce("trial_ends_at", $3), "updated_at" = now()
          WHERE "id" = $1`,
        [id, to, starts ? this.signups.trialEnd() : null],
      );
      await this.log.record(manager, actor, action, {
        tenantId: id,
        subject: before.name,
        ...(detail === undefined ? {} : { detail }),
      });
      return this.one(manager, id);
    });
  }

  /** A laboratory from before signup existed has no trial and gets none. */
  private async neverOpened(manager: EntityManager, id: string): Promise<boolean> {
    const rows = await manager.query<unknown[]>(
      `SELECT 1 FROM "lab_signups" WHERE "tenant_id" = $1`,
      [id],
    );
    return rows.length > 0;
  }

  private async locked(
    manager: EntityManager,
    id: string,
  ): Promise<Pick<LaboratoryRow, "name" | "status" | "reportsIncluded" | "trialEndsAt">> {
    const rows = await manager.query<LaboratoryRow[]>(
      `SELECT "name", "status", "reports_included" AS "reportsIncluded",
              "trial_ends_at" AS "trialEndsAt"
         FROM "tenants" WHERE "id" = $1 AND "status" <> 'MASTER' FOR UPDATE`,
      [id],
    );
    if (!rows[0]) throw notFound();
    return rows[0];
  }

  private async one(manager: EntityManager, id: string): Promise<LaboratoryRow> {
    const rows = await manager.query<LaboratoryRow[]>(`${ROWS} WHERE t."id" = $1`, [id]);
    if (!rows[0]) throw notFound();
    return rows[0];
  }

  private tellOwner(row: LaboratoryRow): void {
    if (row.ownerEmail === null || !this.mail.available()) return;
    void this.mail
      .send({
        to: row.ownerEmail,
        subject: `${row.name} is ready`,
        ...writeLetter({
          heading: `${row.name} is ready`,
          name: row.ownerName,
          lines: ["Your laboratory has been approved. You can sign in now."],
          facts: [{ label: "Lab ID, to quote when you ask us for help", value: row.code }],
          action: this.webBaseUrl
            ? { label: "Sign in", url: `${this.webBaseUrl}/login` }
            : undefined,
        }),
      })
      .catch((error: unknown) => {
        this.logger.warn(`An owner was not emailed about their approval: ${String(error)}`);
      });
  }
}

const notFound = () =>
  new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such laboratory." });
