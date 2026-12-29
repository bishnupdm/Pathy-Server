import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";

import type { AuthenticatedUser } from "../auth/types/authenticated-user.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated, PaginationQueryDto } from "../common/http/pagination.dto.js";
import { phoneDigits } from "../common/http/phone-digits.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import type { NewTicketDto, TicketQueryDto } from "./dto/ticket.dto.js";
import { likeTerm, PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";

export interface Ticket {
  id: string;
  number: number;
  subject: string;
  message: string;
  phone: string;
  raisedBy: string;
  createdAt: Date;
  resolvedAt: Date | null;
  /** Empty when it was resolved without one. */
  answer: string;
}

/** As the admin site lists it: from every laboratory. */
export interface LaboratoryTicket extends Ticket {
  tenantId: string;
  labId: string;
  labName: string;
  resolvedBy: string | null;
  /** The request id it was raised with. Null unless it is about something that broke. */
  reference: string | null;
  /** Whether that is still in the list of errors, and fixed. Null when it is not there. */
  error: "open" | "resolved" | null;
}

const COLUMNS = `
  s."id", s."number", s."subject", s."message", s."phone", s."raised_by" AS "raisedBy",
  s."created_at" AS "createdAt", s."resolved_at" AS "resolvedAt", s."answer"`;

/** Their own, and for the account owner the whole laboratory's. */
const THEIRS = `
  FROM "support_tickets" s
 WHERE s."tenant_id" = $1 AND ($2 OR s."user_id" = $3)
   AND ($4 = '' OR s."subject" ILIKE $4 OR s."message" ILIKE $4
        OR concat('#', s."number") ILIKE $4)`;

const MATCHING = `
  FROM "support_tickets" s
  JOIN "tenants" t ON t."id" = s."tenant_id"
  LEFT JOIN "platform_operators" o ON o."id" = s."resolved_by"
  LEFT JOIN "server_errors" e ON e."id" = s."error_id"
 WHERE (s."resolved_at" IS NOT NULL) = $1
   AND ($2 = '' OR s."subject" ILIKE $2 OR s."raised_by" ILIKE $2 OR t."name" ILIKE $2
        OR t."code" ILIKE $2 OR concat('#', s."number") ILIKE $2
        OR regexp_replace(s."phone", '[^0-9]', '', 'g') LIKE '%' || $3::text || '%')`;

/**
 * A laboratory asking the people who run this for help (docs/SAAS_PLAN.md §6.1).
 *
 * The one place an operator reads words a laboratory wrote. They are what
 * somebody chose to send, and the form asks them to leave patients out.
 */
@Injectable()
export class TicketsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
  ) {}

  // -------------------------------------------------------------- a laboratory

  async raise(
    { tenantId, tenantCode }: TenantContext,
    user: AuthenticatedUser,
    dto: NewTicketDto,
  ): Promise<Ticket> {
    const [made] = await this.dataSource.query<Ticket[]>(
      `INSERT INTO "support_tickets" AS s
         ("tenant_id", "user_id", "raised_by", "phone", "subject", "message", "reference",
          "error_id")
       VALUES ($1, $2, $3, $4, $5, $6, $7::varchar,
               (SELECT "id" FROM "server_errors"
                 WHERE "last_request_id" = $7::varchar AND "lab_id" = $8 LIMIT 1))
       RETURNING ${COLUMNS}`,
      [
        tenantId,
        user.userId,
        user.name || user.email,
        dto.phone,
        dto.subject,
        dto.message,
        dto.reference ?? null,
        tenantCode,
      ],
    );
    if (!made) throw new Error("The ticket was not saved.");
    return made;
  }

  async ofLaboratory(
    { tenantId, isOwner }: TenantContext,
    user: AuthenticatedUser,
    query: PaginationQueryDto,
  ): Promise<Paginated<Ticket>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const which = [tenantId, isOwner, user.userId, likeTerm(query.search)];
    const [rows, count] = await Promise.all([
      this.dataSource.query<Ticket[]>(
        `SELECT ${COLUMNS} ${THEIRS}
          ORDER BY s."created_at" DESC, s."id" LIMIT $5 OFFSET $6`,
        [...which, take, skip],
      ),
      this.dataSource.query<{ total: number }[]>(
        `SELECT count(*)::int AS "total" ${THEIRS}`,
        which,
      ),
    ]);
    return { rows, meta: paginatedMeta(page, pageSize, count[0]?.total ?? 0) };
  }

  // --------------------------------------------------------------- operators

  async list(query: TicketQueryDto): Promise<Paginated<LaboratoryTicket>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const which = [
      query.state === "resolved",
      likeTerm(query.search),
      query.search ? phoneDigits(query.search) : null,
    ];
    const [rows, count] = await Promise.all([
      this.dataSource.query<LaboratoryTicket[]>(
        `SELECT ${COLUMNS}, t."id" AS "tenantId", t."code" AS "labId", t."name" AS "labName",
                o."name" AS "resolvedBy", s."reference",
                CASE WHEN e."id" IS NULL THEN NULL
                     WHEN e."resolved_at" IS NULL THEN 'open' ELSE 'resolved' END AS "error"
           ${MATCHING}
          ORDER BY coalesce(s."resolved_at", s."created_at") DESC, s."id" LIMIT $4 OFFSET $5`,
        [...which, take, skip],
      ),
      this.dataSource.query<{ total: number }[]>(
        `SELECT count(*)::int AS "total" ${MATCHING}`,
        which,
      ),
    ]);
    return { rows, meta: paginatedMeta(page, pageSize, count[0]?.total ?? 0) };
  }

  async resolve(actor: Actor, id: string, answer: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const [ticket] = await manager.query<
        { number: number; tenant_id: string; resolved: boolean; lab: string }[]
      >(
        `SELECT s."number", s."tenant_id", s."resolved_at" IS NOT NULL AS "resolved",
                t."name" AS "lab"
           FROM "support_tickets" s JOIN "tenants" t ON t."id" = s."tenant_id"
          WHERE s."id" = $1 FOR UPDATE OF s`,
        [id],
      );
      if (!ticket) {
        throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such ticket." });
      }
      if (ticket.resolved) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: "Somebody already resolved that ticket.",
        });
      }
      await manager.query(
        `UPDATE "support_tickets"
            SET "resolved_at" = now(), "resolved_by" = $2, "answer" = $3 WHERE "id" = $1`,
        [id, actor.operatorId, answer],
      );
      // Its number and not its words: the log outlives a laboratory's records.
      await this.log.record(manager, actor, "ticket.resolved", {
        tenantId: ticket.tenant_id,
        subject: ticket.lab,
        detail: `Ticket #${String(ticket.number)}`,
      });
    });
  }
}
