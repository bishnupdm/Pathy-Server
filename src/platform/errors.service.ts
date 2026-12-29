import { Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import type { ErrorQueryDto } from "./dto/platform.dto.js";
import { likeTerm, PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";

export interface ServerError {
  id: string;
  labId: string;
  labName: string | null;
  happenedIn: string;
  kind: string;
  place: string;
  times: number;
  lastRequestId: string | null;
  firstAt: Date;
  lastAt: Date;
  resolvedAt: Date | null;
}

const MATCHING = `
  FROM "server_errors" e LEFT JOIN "tenants" t ON t."code" = e."lab_id"
 WHERE (e."resolved_at" IS NOT NULL) = $1
   AND ($2 = '' OR e."lab_id" ILIKE $2 OR t."name" ILIKE $2 OR e."happened_in" ILIKE $2
        OR e."last_request_id" ILIKE $2
        OR EXISTS (SELECT 1 FROM "support_tickets" s
                    WHERE s."error_id" = e."id" AND s."reference" ILIKE $2))`;

/** Reads the list that `ErrorListService` writes (docs/API.md §25.6). */
@Injectable()
export class ErrorsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
  ) {}

  async list(query: ErrorQueryDto): Promise<Paginated<ServerError>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const which = [query.state === "resolved", likeTerm(query.search)];
    const [rows, count] = await Promise.all([
      this.dataSource.query<ServerError[]>(
        `SELECT e."id", e."lab_id" AS "labId", t."name" AS "labName",
                e."happened_in" AS "happenedIn", e."kind", e."place", e."times",
                e."last_request_id" AS "lastRequestId", e."first_at" AS "firstAt",
                e."last_at" AS "lastAt", e."resolved_at" AS "resolvedAt"
           ${MATCHING}
          ORDER BY e."last_at" DESC, e."id" LIMIT $3 OFFSET $4`,
        [...which, take, skip],
      ),
      this.dataSource.query<{ total: number }[]>(
        `SELECT count(*)::int AS "total" ${MATCHING}`,
        which,
      ),
    ]);
    return { rows, meta: paginatedMeta(page, pageSize, count[0]?.total ?? 0) };
  }

  /** It comes back by itself if the same thing breaks again. */
  async resolve(actor: Actor, id: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const [rows] = await manager.query<[{ happened_in: string; lab_id: string }[], number]>(
        `UPDATE "server_errors" SET "resolved_at" = now()
          WHERE "id" = $1 AND "resolved_at" IS NULL RETURNING "happened_in", "lab_id"`,
        [id],
      );
      const found = rows[0];
      if (!found) {
        throw new NotFoundException({
          code: ApiErrorCode.NOT_FOUND,
          message: "Somebody already marked that as fixed.",
        });
      }
      await this.log.record(manager, actor, "error.resolved", {
        subject: found.lab_id || "No laboratory",
        detail: found.happened_in,
      });
    });
  }
}
