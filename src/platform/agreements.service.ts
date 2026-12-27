import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import type { AgreementDto } from "./dto/announcement.dto.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";

export const AGREEMENT_KINDS = ["TERMS", "PRIVACY", "DATA_AGREEMENT"] as const;
export type AgreementKind = (typeof AGREEMENT_KINDS)[number];

export interface Agreement {
  id: string;
  kind: AgreementKind;
  version: number;
  /** What changed from the version before. */
  summary: string;
  publishedAt: Date;
}

export interface Acceptance extends Agreement {
  /** The newest version of its kind. */
  current: boolean;
  /** Null when nobody there has accepted it. */
  acceptedAt: Date | null;
  acceptedBy: string | null;
  email: string | null;
}

export interface Signer {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly ipAddress: string | null;
}

const COLUMNS = `d."id", d."kind", d."version", d."summary", d."published_at" AS "publishedAt"`;
/** In the order somebody reads them. */
const ORDER = `CASE d."kind" WHEN 'TERMS' THEN 1 WHEN 'PRIVACY' THEN 2 ELSE 3 END`;
export const CURRENT = `NOT EXISTS (
  SELECT 1 FROM "legal_documents" n WHERE n."kind" = d."kind" AND n."version" > d."version")`;

/**
 * The terms, the privacy policy and the data agreement, and who accepted which
 * version of each (docs/SAAS_PLAN.md §6).
 *
 * Nothing here ever changes: a correction is a new version, and every
 * laboratory is asked again. **Nobody is locked out for not having accepted
 * one yet** — a laboratory with patients waiting is told, and carries on.
 */
@Injectable()
export class AgreementsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
  ) {}

  current(manager: EntityManager = this.dataSource.manager): Promise<Agreement[]> {
    return manager.query<Agreement[]>(
      `SELECT ${COLUMNS} FROM "legal_documents" d WHERE ${CURRENT} ORDER BY ${ORDER}`,
    );
  }

  /** The words. The newest version, unless one is named. */
  async read(kind: AgreementKind, version: number | null): Promise<Agreement & { body: string }> {
    const [found] = await this.dataSource.query<(Agreement & { body: string })[]>(
      `SELECT ${COLUMNS}, d."body" FROM "legal_documents" d
        WHERE d."kind" = $1 AND ($2::int IS NULL OR d."version" = $2)
        ORDER BY d."version" DESC LIMIT 1`,
      [kind, version],
    );
    if (!found) {
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "That has not been published.",
      });
    }
    return found;
  }

  /**
   * Every current document, and each older one this laboratory accepted.
   * `manager` is a signup's own transaction.
   */
  ofLaboratory(tenantId: string): Promise<Acceptance[]> {
    return this.dataSource.query<Acceptance[]>(
      `SELECT ${COLUMNS}, ${CURRENT} AS "current", a."accepted_at" AS "acceptedAt",
              a."name" AS "acceptedBy", a."email"
         FROM "legal_documents" d
         LEFT JOIN "legal_acceptances" a ON a."document_id" = d."id" AND a."tenant_id" = $1
        WHERE a."id" IS NOT NULL OR ${CURRENT}
        ORDER BY ${ORDER}, d."version" DESC`,
      [tenantId],
    );
  }

  /**
   * `documentIds` is what was on the screen. Refused when that was not every
   * current one, so nobody is recorded as agreeing to words they never saw.
   */
  async accept(
    manager: EntityManager,
    tenantId: string,
    signer: Signer,
    documentIds: readonly string[],
  ): Promise<void> {
    const current = await this.current(manager);
    if (!current.every((document) => documentIds.includes(document.id))) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "Read and accept the terms, the privacy policy and the data agreement first.",
      });
    }
    await manager.query(
      `INSERT INTO "legal_acceptances" ("tenant_id", "document_id", "user_id", "name", "email",
                                        "ip_address")
       SELECT $1, unnest($2::uuid[]), $3, $4, $5, $6 ON CONFLICT DO NOTHING`,
      [
        tenantId,
        current.map((document) => document.id),
        signer.userId,
        signer.name,
        signer.email,
        signer.ipAddress,
      ],
    );
  }

  // --------------------------------------------------------------- operators

  /** Every version, and how many working laboratories have accepted each. */
  list(): Promise<(Agreement & { current: boolean; accepted: number; waiting: number })[]> {
    return this.dataSource.query(
      `SELECT ${COLUMNS}, ${CURRENT} AS "current", n."accepted",
              (SELECT count(*)::int FROM "tenants" WHERE "status" = 'ACTIVE') - n."accepted"
                AS "waiting"
         FROM "legal_documents" d
         CROSS JOIN LATERAL (
           SELECT count(*)::int AS "accepted" FROM "legal_acceptances" a
             JOIN "tenants" t ON t."id" = a."tenant_id" AND t."status" = 'ACTIVE'
            WHERE a."document_id" = d."id"
         ) n
        ORDER BY ${ORDER}, d."version" DESC`,
    );
  }

  /** Every laboratory's owner is asked to accept it the next time they look. */
  async publish(actor: Actor, dto: AgreementDto): Promise<Agreement> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const [made] = await manager.query<Agreement[]>(
          `INSERT INTO "legal_documents" AS d ("kind", "version", "summary", "body", "published_by")
           SELECT $1::varchar, coalesce(max("version"), 0) + 1, $2, $3, $4
             FROM "legal_documents" WHERE "kind" = $1
           RETURNING ${COLUMNS}`,
          [dto.kind, dto.summary, dto.body, actor.operatorId],
        );
        if (!made) throw new Error("The document was not saved.");
        await this.log.record(manager, actor, "agreement.published", {
          subject: `${dto.kind}, version ${String(made.version)}`,
        });
        return made;
      });
    } catch (error) {
      if (sqlStateOf(error) !== SqlState.UNIQUE_VIOLATION) throw error;
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "Somebody else published one a moment ago. Look at theirs first.",
      });
    }
  }
}
