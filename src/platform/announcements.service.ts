import { ConflictException, Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated, PaginationQueryDto } from "../common/http/pagination.dto.js";
import type { AnnouncementDto } from "./dto/announcement.dto.js";
import { likeTerm, PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";

export const ANNOUNCEMENT_KINDS = ["NOTICE", "MAINTENANCE"] as const;
export type AnnouncementKind = (typeof ANNOUNCEMENT_KINDS)[number];

export interface Announcement {
  id: string;
  kind: AnnouncementKind;
  title: string;
  message: string;
  /** Null is every laboratory. */
  labName: string | null;
  onScreen: boolean;
  byEmail: boolean;
  showsFrom: Date;
  showsUntil: Date | null;
  createdBy: string;
  createdAt: Date;
  /** How many of its emails have gone, and how many there are. */
  sent: number;
  emails: number;
}

const FROM = `
  FROM "platform_announcements" a
  JOIN "platform_operators" o ON o."id" = a."created_by"
  LEFT JOIN "tenants" t ON t."id" = a."tenant_id"
 WHERE ($1 = '' OR a."title" ILIKE $1 OR a."message" ILIKE $1 OR t."name" ILIKE $1)`;

/** Something to tell every laboratory, or one: on screen, by email, or both. */
@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
  ) {}

  async list(query: PaginationQueryDto): Promise<Paginated<Announcement>> {
    const { page, pageSize, skip, take } = paginationOf(query);
    const term = likeTerm(query.search);
    const [rows, count] = await Promise.all([
      this.dataSource.query<Announcement[]>(
        `SELECT a."id", a."kind", a."title", a."message", t."name" AS "labName",
                a."on_screen" AS "onScreen", a."by_email" AS "byEmail",
                a."shows_from" AS "showsFrom", a."shows_until" AS "showsUntil",
                o."name" AS "createdBy", a."created_at" AS "createdAt",
                (SELECT count(*)::int FROM "platform_emails" e
                  WHERE e."announcement_id" = a."id") AS "emails",
                (SELECT count(e."sent_at")::int FROM "platform_emails" e
                  WHERE e."announcement_id" = a."id") AS "sent"
           ${FROM} ORDER BY a."created_at" DESC, a."id" LIMIT $2 OFFSET $3`,
        [term, take, skip],
      ),
      this.dataSource.query<{ total: number }[]>(`SELECT count(*)::int AS "total" ${FROM}`, [term]),
    ]);
    return { rows, meta: paginatedMeta(page, pageSize, count[0]?.total ?? 0) };
  }

  /** The emails go out in the background, one to each owner whatever they own. */
  create(actor: Actor, dto: AnnouncementDto): Promise<{ id: string }> {
    return this.dataSource.transaction(async (manager) => {
      const [made] = await manager.query<{ id: string }[]>(
        `INSERT INTO "platform_announcements"
           ("kind", "title", "message", "tenant_id", "on_screen", "by_email",
            "shows_from", "shows_until", "created_by")
         VALUES ($1, $2, $3, $4, $5, $6, coalesce($7::timestamptz, now()), $8, $9)
         RETURNING "id"`,
        [
          dto.kind,
          dto.title,
          dto.message,
          dto.tenantId,
          dto.onScreen,
          dto.byEmail,
          dto.from,
          dto.until,
          actor.operatorId,
        ],
      );
      if (!made) throw new Error("The announcement was not saved.");
      if (dto.byEmail) {
        await manager.query(
          `INSERT INTO "platform_emails" ("about", "announcement_id", "tenant_id", "to_address",
                                          "subject", "body")
           SELECT DISTINCT ON (u."id") concat('announcement:', $1::uuid, ':', u."id"), $1::uuid,
                  t."id", u."email", $2, concat('Hello ', u."name", E',\\n\\n', $3::text)
             FROM "tenants" t
             JOIN "tenant_memberships" m ON m."tenant_id" = t."id" AND m."is_owner"
             JOIN "users" u ON u."id" = m."user_id" AND u."status" = 'ACTIVE'
            WHERE t."status" = 'ACTIVE' AND ($4::uuid IS NULL OR t."id" = $4)
            ORDER BY u."id", t."created_at"`,
          [made.id, dto.title, dto.message, dto.tenantId],
        );
      }
      await this.log.record(manager, actor, "announcement.made", {
        ...(dto.tenantId === null ? {} : { tenantId: dto.tenantId }),
        subject: dto.title,
      });
      return made;
    });
  }

  /** Off every screen now. An email that has gone has gone; the rest do not. */
  end(actor: Actor, id: string): Promise<void> {
    return this.dataSource.transaction(async (manager) => {
      const [rows] = await manager.query<[{ title: string }[], number]>(
        `UPDATE "platform_announcements"
            SET "shows_until" = now(), "shows_from" = least("shows_from", now())
          WHERE "id" = $1 AND "on_screen" AND "shows_until" > now() RETURNING "title"`,
        [id],
      );
      if (!rows[0]) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: "That is not on screen any more.",
        });
      }
      await manager.query(
        `DELETE FROM "platform_emails"
          WHERE "announcement_id" = $1 AND "sent_at" IS NULL AND "attempts" = 0`,
        [id],
      );
      await this.log.record(manager, actor, "announcement.ended", { subject: rows[0].title });
    });
  }
}
