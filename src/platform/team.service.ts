import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import type { OperatorRole } from "./operators.service.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: OperatorRole;
  status: "ACTIVE" | "INACTIVE";
  lastSignInAt: Date | null;
}

const ROWS = `
  SELECT o."id", o."name", o."email", o."role", o."status",
         (SELECT max(l."created_at") FROM "platform_audit_logs" l
           WHERE l."operator_id" = o."id" AND l."action" = 'sign-in') AS "lastSignInAt"
    FROM "platform_operators" o`;

/**
 * The operators, and what each may do.
 *
 * Nobody can be added from here: that takes access to the server
 * (`operator:create`), so a stolen session cannot make itself a colleague.
 */
@Injectable()
export class TeamService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
  ) {}

  list(): Promise<TeamMember[]> {
    return this.dataSource.query<TeamMember[]>(
      `${ROWS} ORDER BY o."status", lower(o."name"), o."id"`,
    );
  }

  setRole(actor: Actor, id: string, role: OperatorRole): Promise<TeamMember> {
    return this.change(actor, id, async (manager, member) => {
      if (member.role === role) return;
      await manager.query(`UPDATE "platform_operators" SET "role" = $2 WHERE "id" = $1`, [
        id,
        role,
      ]);
      await this.log.record(manager, actor, "operator.role", {
        subject: member.name,
        detail: `${member.role} to ${role}`,
      });
    });
  }

  /** Signed out everywhere at once, and kept: the log names them. */
  setActive(actor: Actor, id: string, active: boolean): Promise<TeamMember> {
    return this.change(actor, id, async (manager, member) => {
      if ((member.status === "ACTIVE") === active) return;
      await manager.query(`UPDATE "platform_operators" SET "status" = $2 WHERE "id" = $1`, [
        id,
        active ? "ACTIVE" : "INACTIVE",
      ]);
      await manager.query(`DELETE FROM "platform_sessions" WHERE "operator_id" = $1`, [id]);
      await this.log.record(manager, actor, active ? "operator.restored" : "operator.retired", {
        subject: member.name,
      });
    });
  }

  /**
   * Never their own, so there is always an owner left. Both rows are locked and
   * the asker's read again: two owners demoting each other at the same moment
   * would otherwise leave none.
   */
  private async change(
    actor: Actor,
    id: string,
    write: (manager: EntityManager, member: TeamMember) => Promise<void>,
  ): Promise<TeamMember> {
    if (id === actor.operatorId) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: "You cannot change your own access. Ask another owner.",
      });
    }
    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.query<TeamMember[]>(
        `SELECT "id", "name", "role", "status" FROM "platform_operators"
          WHERE "id" = ANY($1) ORDER BY "id" FOR UPDATE`,
        [[id, actor.operatorId]],
      );
      const asker = locked.find((row) => row.id === actor.operatorId);
      if (asker?.role !== "OWNER" || asker.status !== "ACTIVE") {
        throw new ForbiddenException({
          code: ApiErrorCode.FORBIDDEN,
          message: "Your own access changed. Reload the page.",
        });
      }
      const member = locked.find((row) => row.id === id);
      if (!member) {
        throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such operator." });
      }
      await write(manager, member);
      const [after] = await manager.query<TeamMember[]>(`${ROWS} WHERE o."id" = $1`, [id]);
      return after ?? member;
    });
  }
}
