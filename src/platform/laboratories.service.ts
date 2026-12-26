import { ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { MailService } from "../common/mail/mail.service.js";
import type { TenantStatus } from "../database/entities/status.js";
import type { LaboratoryQueryDto } from "./dto/platform.dto.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor, PlatformAction } from "./platform-log.service.js";
import { SignupsService } from "./signups.service.js";

export interface LaboratoryRow {
  id: string;
  code: string;
  name: string;
  status: TenantStatus;
  reportsIncluded: boolean;
  trialEndsAt: Date | null;
  createdAt: Date;
  ownerName: string | null;
  ownerEmail: string | null;
  ownerPhone: string | null;
  branches: number;
  members: number;
  casesThisMonth: number;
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
         t."created_at" AS "createdAt",
         owner."name" AS "ownerName", owner."email" AS "ownerEmail", owner."phone" AS "ownerPhone",
         (SELECT count(*)::int FROM "branches" b
           WHERE b."tenant_id" = t."id" AND b."status" = 'ACTIVE') AS "branches",
         (SELECT count(*)::int FROM "tenant_memberships" m
           WHERE m."tenant_id" = t."id" AND m."status" = 'ACTIVE') AS "members",
         (SELECT count(*)::int FROM "orders" o
           WHERE o."tenant_id" = t."id"
             AND o."created_at" >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')
                                   AT TIME ZONE 'Asia/Kolkata') AS "casesThisMonth"
    FROM "tenants" t
    LEFT JOIN "tenant_memberships" om ON om."tenant_id" = t."id" AND om."is_owner"
    LEFT JOIN "users" owner ON owner."id" = om."user_id"
`;

const SEARCH = `($1 = '' OR t."name" ILIKE $1 OR t."code" ILIKE $1 OR owner."email" ILIKE $1)`;

@Injectable()
export class LaboratoriesService {
  private readonly logger = new Logger(LaboratoriesService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly signups: SignupsService,
    private readonly mail: MailService,
    private readonly log: PlatformLogService,
  ) {}

  async list(query: LaboratoryQueryDto): Promise<Paginated<LaboratoryRow>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const term = query.search ? `%${query.search.replace(/[\\%_]/g, "\\$&")}%` : "";
    const status = query.status ?? "";

    const [rows, count] = await Promise.all([
      this.dataSource.query<LaboratoryRow[]>(
        `${ROWS} WHERE ${SEARCH} AND ($2 = '' OR t."status" = $2)
          ORDER BY (t."status" = 'PENDING') DESC, t."created_at" DESC, t."id"
          LIMIT $3 OFFSET $4`,
        [term, status, take, skip],
      ),
      this.dataSource.query<{ total: number }[]>(
        `SELECT count(*)::int AS "total"
           FROM "tenants" t
           LEFT JOIN "tenant_memberships" om ON om."tenant_id" = t."id" AND om."is_owner"
           LEFT JOIN "users" owner ON owner."id" = om."user_id"
          WHERE ${SEARCH} AND ($2 = '' OR t."status" = $2)`,
        [term, status],
      ),
    ]);
    return { rows, meta: paginatedMeta(page, pageSize, count[0]?.total ?? 0) };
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

  reopen(actor: Actor, id: string): Promise<LaboratoryRow> {
    return this.move(actor, id, ["SUSPENDED"], "ACTIVE", "laboratory.reopened");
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
         FROM "tenants" WHERE "id" = $1 FOR UPDATE`,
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
        text: [
          `Hello ${row.ownerName ?? ""},`,
          "",
          `${row.name} has been approved. You can sign in now.`,
          `Your Lab ID is ${row.code}. Quote it when you ask us for help.`,
        ].join("\n"),
      })
      .catch((error: unknown) => {
        this.logger.warn(`An owner was not emailed about their approval: ${String(error)}`);
      });
  }
}

const notFound = () =>
  new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such laboratory." });
