import { Injectable, Logger } from "@nestjs/common";
import { DataSource } from "typeorm";

import { AlertsService } from "../common/alerts/alerts.service.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { AuditChanges } from "./audit-changes.js";
import { ACCOUNT_ENTITY } from "./audit-targets.js";
import type { AuditTarget } from "./audit-targets.js";
import type { AuditQueryDto } from "./dto/audit.dto.js";
import { AuditLog } from "./entities/audit-log.entity.js";

export interface AuditOrigin {
  requestId?: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface AuditEntry extends AuditOrigin {
  actorName: string;
  branchId: string | null;
  entity: string;
  entityId: string | null;
  entityLabel: string | null;
  action: string;
  changes: AuditChanges | null;
}

export interface Snapshot {
  row: Record<string, unknown>;
  label: string | null;
  branchId: string | null;
}

export type AccountAction =
  | "sign-in"
  | "sign-in.failed"
  | "sign-in.locked"
  | "password.change"
  | "password.reset"
  | "profile.update"
  | "two-step.on"
  | "two-step.off"
  | "two-step.recovery-code";

/** The activity log (docs/API.md §24). */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly repositories: TenantRepositoryFactory,
    private readonly alerts: AlertsService,
  ) {}

  async list(context: TenantContext, query: AuditQueryDto): Promise<Paginated<AuditLog>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    const builder = this.repositories.for(AuditLog, context).createQueryBuilder("log");

    // Something done at a branch the caller may not act in is not theirs to
    // read; something belonging to no branch is the laboratory's own.
    if (context.authorizedBranchIds.length === 0) builder.andWhere("log.branchId IS NULL");
    else {
      builder.andWhere("(log.branchId IS NULL OR log.branchId IN (:...branches))", {
        branches: context.authorizedBranchIds,
      });
    }

    if (query.branchId) {
      builder.andWhere("log.branchId = :branchId", { branchId: query.branchId });
    }
    if (query.entity) {
      builder.andWhere("log.entity IN (:...entities)", { entities: query.entity.split(",") });
    }
    if (query.from) builder.andWhere("log.createdAt >= :from", { from: query.from });
    if (query.before) builder.andWhere("log.createdAt < :before", { before: query.before });
    if (query.search) {
      builder.andWhere("(log.actorName ILIKE :search OR log.entityLabel ILIKE :search)", {
        search: `%${query.search.trim().replace(/\s+/g, " ")}%`,
      });
    }

    const [rows, total] = await builder
      .orderBy("log.createdAt", "DESC")
      .addOrderBy("log.id", "DESC")
      .offset(skip)
      .limit(take)
      .getManyAndCount();

    return { rows, meta: paginatedMeta(page, pageSize, total) };
  }

  /**
   * Write one entry.
   *
   * Never throws: the work it describes has already committed, and telling a
   * cashier their payment failed when it did not is the worse of the two. A
   * lost entry is an error line and an alert.
   */
  async record(context: TenantContext, entry: AuditEntry): Promise<void> {
    try {
      await this.repositories.for(AuditLog, context).insert({
        ...entry,
        userId: context.userId,
        actorName: entry.actorName.slice(0, 200),
        entityLabel: entry.entityLabel?.slice(0, 300) ?? null,
        userAgent: entry.userAgent?.slice(0, 400) ?? null,
      });
    } catch (error) {
      this.lost(`${entry.entity} ${entry.action}`, error);
    }
  }

  /**
   * Something that happened to a login rather than inside one laboratory.
   *
   * Written once for each laboratory the person actively works in, because an
   * attempt on their account is each of those laboratories' business.
   */
  async recordAccount(
    user: { id: string; name: string },
    action: AccountAction,
    origin: AuditOrigin,
  ): Promise<void> {
    try {
      await this.dataSource.query(
        `INSERT INTO "audit_logs"
           ("tenant_id", "user_id", "actor_name", "entity", "entity_id", "entity_label",
            "action", "ip_address", "user_agent")
         SELECT m."tenant_id", $1, $2, $3, $1, $2, $4, $5, $6
           FROM "tenant_memberships" m
          WHERE m."user_id" = $1 AND m."status" = 'ACTIVE'`,
        [
          user.id,
          user.name,
          ACCOUNT_ENTITY,
          action,
          origin.ipAddress,
          origin.userAgent?.slice(0, 400) ?? null,
        ],
      );
    } catch (error) {
      this.lost(`${ACCOUNT_ENTITY} ${action}`, error);
    }
  }

  private lost(what: string, error: unknown): void {
    this.logger.error(
      `Activity log entry lost: ${what}`,
      error instanceof Error ? error.stack : String(error),
    );
    this.alerts.raise("Activity log", [`An activity log entry could not be written: ${what}.`]);
  }

  /** The record as it stands, or null when it is not this laboratory's. */
  async snapshot(
    context: TenantContext,
    target: AuditTarget,
    id: string,
  ): Promise<Snapshot | null> {
    try {
      const rows = await this.dataSource.query<
        { row: Record<string, unknown>; label: string | null; branch: string | null }[]
      >(
        `SELECT to_jsonb(t) AS "row", ${target.label} AS "label",
                ${target.branch ?? "NULL::uuid"} AS "branch"
           FROM "${target.table}" t
          WHERE t."id" = $1 AND t."tenant_id" = $2`,
        [id, context.tenantId],
      );
      const found = rows[0];
      return found ? { row: found.row, label: found.label, branchId: found.branch } : null;
    } catch (error) {
      this.logger.error(
        `Activity log could not read ${target.table}`,
        error instanceof Error ? error.stack : String(error),
      );
      return null;
    }
  }
}
