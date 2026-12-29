import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import type { LogQueryDto } from "./dto/platform.dto.js";

/** Who is asking. Null fields when it was the laboratory's own owner. */
export interface Actor {
  readonly operatorId: string | null;
  readonly name: string;
  readonly ipAddress: string | null;
}

export type PlatformAction =
  | "sign-in"
  | "sign-in.failed"
  | "laboratory.invited"
  | "invitation.sent-again"
  | "invitation.cancelled"
  | "laboratory.opened"
  | "laboratory.approved"
  | "laboratory.suspended"
  | "laboratory.reopened"
  | "reports.on"
  | "reports.off"
  | "error.resolved"
  | "ticket.resolved"
  | "operator.added"
  | "operator.access"
  | "operator.link"
  | "operator.ready"
  | "operator.withdrawn"
  | "operator.retired"
  | "operator.restored"
  | "account.name"
  | "account.password"
  | "account.authenticator"
  | "account.signed-out"
  | "settings.saved"
  | "starter-tests.given"
  | "master.started"
  | "master.added"
  | "master.changed"
  | "master.retired"
  | "master.reinstated"
  | "master.imported"
  | "billing.started"
  | "plan.saved"
  | "plan.chosen"
  | "plan.cancelled"
  | "subscription.set"
  | "details.saved"
  | "invoice.paid"
  | "invoice.void"
  | "announcement.made"
  | "announcement.ended"
  | "agreement.published"
  | "agreement.accepted"
  | "data.exported"
  | "laboratory.closing"
  | "laboratory.staying"
  | "laboratory.closed"
  | "laboratory.erased";

export interface PlatformLogEntry {
  id: string;
  actorName: string;
  action: PlatformAction;
  subject: string | null;
  detail: string | null;
  createdAt: Date;
}

const MATCHING = `
  FROM "platform_audit_logs" l LEFT JOIN "tenants" t ON t."id" = l."tenant_id"
 WHERE ($1 = '' OR l."subject" ILIKE $1 OR t."code" ILIKE $1 OR l."actor_name" ILIKE $1)
   AND ($2::uuid IS NULL OR l."operator_id" = $2)`;

/** What an `ILIKE` is given: `%` and `_` typed by a person mean themselves. */
export const likeTerm = (search: string | undefined): string =>
  search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : "";

/**
 * What operators did. `audit_logs` belongs to laboratories and cannot hold it.
 *
 * Written with the caller's transaction, so nothing an operator does can
 * happen without its entry.
 */
@Injectable()
export class PlatformLogService {
  constructor(private readonly dataSource: DataSource) {}

  async record(
    manager: EntityManager,
    actor: Actor,
    action: PlatformAction,
    about: { tenantId?: string; subject?: string; detail?: string } = {},
  ): Promise<void> {
    await manager.query(
      `INSERT INTO "platform_audit_logs"
         ("operator_id", "actor_name", "action", "tenant_id", "subject", "detail", "ip_address")
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        actor.operatorId,
        actor.name,
        action,
        about.tenantId ?? null,
        about.subject ?? null,
        about.detail ?? null,
        actor.ipAddress,
      ],
    );
  }

  /** Searched by laboratory: its name, or the Lab ID its members quote. */
  async list(query: LogQueryDto): Promise<Paginated<PlatformLogEntry>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const asked = [likeTerm(query.search), query.operatorId ?? null];
    const [rows, count] = await Promise.all([
      this.dataSource.query<PlatformLogEntry[]>(
        `SELECT l."id", l."actor_name" AS "actorName", l."action", l."subject", l."detail",
                l."created_at" AS "createdAt"
           ${MATCHING}
          ORDER BY l."created_at" DESC, l."id" DESC LIMIT $3 OFFSET $4`,
        [...asked, take, skip],
      ),
      this.dataSource.query<{ total: number }[]>(
        `SELECT count(*)::int AS "total" ${MATCHING}`,
        asked,
      ),
    ]);
    return { rows, meta: paginatedMeta(page, pageSize, count[0]?.total ?? 0) };
  }
}
