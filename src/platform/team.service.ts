import { randomBytes } from "node:crypto";

import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { newSecret, seal } from "../auth/one-time-code.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { writeLetter } from "../common/mail/letter.js";
import { MailService } from "../common/mail/mail.service.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import type { NewOperatorDto, OperatorAccessDto } from "./dto/team.dto.js";
import { accessInWords, completed, permissionsOf } from "./operator-access.js";
import type { OperatorPermission, OperatorRole } from "./operator-access.js";
import { digest } from "./operators.service.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";
import { SsoService } from "./sso.service.js";

const LINK_HOURS = 72;

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: OperatorRole;
  permissions: readonly OperatorPermission[];
  status: "ACTIVE" | "INACTIVE";
  /** Whether they have a way to sign in yet. */
  ready: boolean;
  /** Until when their link works. Null once they have used it. */
  waitingUntil: Date | null;
  lastSignInAt: Date | null;
  addedAt: Date;
}

/** Shown once, like the email that carries it: only its digest is kept. */
export interface Welcome {
  member: TeamMember;
  /** Null with single sign-on, where there is nothing to set up. */
  link: string | null;
  emailed: boolean;
}

const ROWS = `
  SELECT o."id", o."name", o."email", o."role", o."permissions", o."status",
         o."password_hash" IS NOT NULL AS "ready", o."setup_expires_at" AS "waitingUntil", o."created_at" AS "addedAt",
         (SELECT max(l."created_at") FROM "platform_audit_logs" l
           WHERE l."operator_id" = o."id" AND l."action" = 'sign-in') AS "lastSignInAt"
    FROM "platform_operators" o`;

/**
 * The operators, and what each may do. Owners only.
 *
 * **Anything that lets somebody new in, or makes an owner, is confirmed first**
 * (`OperatorsService.confirm`), so a stolen session cannot make itself a
 * colleague. The caller of `add`, `newLink` and `restore` does that; `change` says
 * when it is needed.
 */
@Injectable()
export class TeamService {
  private readonly logger = new Logger(TeamService.name);
  private readonly serverSecret: string;
  private readonly adminSite: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
    private readonly mail: MailService,
    private readonly sso: SsoService,
    config: ConfigService,
  ) {
    const { auth, platform } = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
    this.serverSecret = auth.jwtSecret;
    this.adminSite = platform.adminOrigins[0] ?? "";
  }

  async list(): Promise<TeamMember[]> {
    const rows = await this.dataSource.query<TeamMember[]>(
      `${ROWS} ORDER BY o."status", o."role", lower(o."name"), o."id"`,
    );
    return rows.map((row) => this.held(row));
  }

  read(id: string): Promise<TeamMember> {
    return this.one(this.dataSource.manager, id);
  }

  async add(actor: Actor, dto: NewOperatorDto): Promise<Welcome> {
    const access = accessOf(dto);
    const token = this.sso.enabled ? null : newToken();
    const member = await this.dataSource.transaction(async (manager) => {
      await this.asOwner(manager, actor);
      const rows = await manager.query<{ id: string }[]>(
        `INSERT INTO "platform_operators"
           ("email", "name", "role", "permissions", "otp_secret", "setup_token_hash",
            "setup_expires_at")
         VALUES ($1, $2, $3, $4, $5, $6, ${EXPIRES("$6")})
         ON CONFLICT ("email") DO NOTHING RETURNING "id"`,
        [dto.email, dto.name, dto.role, access, this.newSecret(), token && digest(token)],
      );
      if (!rows[0]) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message:
            "Somebody with that email address is already on the team, or was removed from it.",
        });
      }
      await this.log.record(manager, actor, "operator.added", {
        subject: dto.name,
        detail: accessInWords(dto.role, access),
      });
      return this.one(manager, rows[0].id);
    });
    return this.welcome(member, token, actor.name);
  }

  /** For a lost phone or a forgotten password: what they had stops working now. */
  async newLink(actor: Actor, id: string): Promise<Welcome> {
    if (this.sso.enabled) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "They sign in with their company account, so there is nothing to set up again.",
      });
    }
    const token = newToken();
    const member = await this.touch(actor, id, async (manager, before) => {
      if (before.status !== "ACTIVE") {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: "They were removed from the team. Let them back in first.",
        });
      }
      await manager.query(
        `UPDATE "platform_operators"
            SET "password_hash" = NULL, "otp_secret" = $2, "otp_last_step" = NULL,
                "setup_token_hash" = $3, "setup_expires_at" = ${EXPIRES("$3")}
          WHERE "id" = $1`,
        [id, this.newSecret(), digest(token)],
      );
      await signOutEverywhere(manager, id);
      await this.log.record(manager, actor, "operator.link", { subject: before.name });
    });
    return this.welcome(member, token, actor.name);
  }

  /** `confirmed` when the owner has just given a code: making an owner needs one. */
  change(actor: Actor, id: string, dto: OperatorAccessDto, confirmed: boolean) {
    const access = accessOf(dto);
    return this.touch(actor, id, async (manager, before) => {
      if (dto.role === "OWNER" && before.role !== "OWNER" && !confirmed) {
        throw new ForbiddenException({
          code: ApiErrorCode.FORBIDDEN,
          message: "Enter the code from your authenticator app to make somebody an owner.",
        });
      }
      await manager.query(
        `UPDATE "platform_operators" SET "name" = $2, "role" = $3, "permissions" = $4
          WHERE "id" = $1`,
        [id, dto.name, dto.role, access],
      );
      const [was, is] = [
        accessInWords(before.role, before.role === "OWNER" ? [] : before.permissions),
        accessInWords(dto.role, access),
      ];
      if (was !== is) {
        await this.log.record(manager, actor, "operator.access", {
          subject: dto.name,
          detail: `${is} Before: ${was}`,
        });
      }
    });
  }

  /**
   * Signed out everywhere at once, and kept: the log names them. Somebody who never
   * did anything here is in no log, so their row goes and the address is free again.
   */
  async retire(actor: Actor, id: string): Promise<{ removed: true }> {
    await this.touch(
      actor,
      id,
      async (manager, member) => {
        const [used] = await manager.query<unknown[]>(
          `SELECT 1 FROM "platform_audit_logs" WHERE "operator_id" = $1 LIMIT 1`,
          [id],
        );
        await signOutEverywhere(manager, id);
        await manager.query(
          used
            ? `UPDATE "platform_operators"
                  SET "status" = 'INACTIVE', "setup_token_hash" = NULL, "setup_expires_at" = NULL
                WHERE "id" = $1`
            : `DELETE FROM "platform_operators" WHERE "id" = $1`,
          [id],
        );
        await this.log.record(manager, actor, used ? "operator.retired" : "operator.withdrawn", {
          subject: member.name,
        });
      },
      false,
    );
    return { removed: true };
  }

  restore(actor: Actor, id: string): Promise<TeamMember> {
    return this.touch(actor, id, async (manager, member) => {
      if (member.status === "ACTIVE") return;
      await manager.query(`UPDATE "platform_operators" SET "status" = 'ACTIVE' WHERE "id" = $1`, [
        id,
      ]);
      await this.log.record(manager, actor, "operator.restored", { subject: member.name });
    });
  }

  // --------------------------------------------------------------------- inside

  private touch(
    actor: Actor,
    id: string,
    write: (manager: EntityManager, member: TeamMember) => Promise<void>,
  ): Promise<TeamMember>;
  private touch(
    actor: Actor,
    id: string,
    write: (manager: EntityManager, member: TeamMember) => Promise<void>,
    readAgain: false,
  ): Promise<null>;
  /**
   * Never their own, so there is always an owner left. Both rows are locked and
   * the asker's read again: two owners demoting each other at the same moment
   * would otherwise leave none.
   */
  private async touch(
    actor: Actor,
    id: string,
    write: (manager: EntityManager, member: TeamMember) => Promise<void>,
    readAgain = true,
  ): Promise<TeamMember | null> {
    if (id === actor.operatorId) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: "You cannot change your own access. Ask another owner.",
      });
    }
    return this.dataSource.transaction(async (manager) => {
      await this.asOwner(manager, actor, id);
      await write(manager, await this.one(manager, id));
      return readAgain ? this.one(manager, id) : null;
    });
  }

  private async asOwner(manager: EntityManager, actor: Actor, alsoLock?: string): Promise<void> {
    const locked = await manager.query<Pick<TeamMember, "id" | "role" | "status">[]>(
      `SELECT "id", "role", "status" FROM "platform_operators"
        WHERE "id" = ANY($1) ORDER BY "id" FOR UPDATE`,
      [[actor.operatorId, alsoLock].filter(Boolean)],
    );
    const asker = locked.find((row) => row.id === actor.operatorId);
    if (asker?.role !== "OWNER" || asker.status !== "ACTIVE") {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: "Your own access changed. Reload the page.",
      });
    }
  }

  private async one(manager: EntityManager, id: string): Promise<TeamMember> {
    const [row] = await manager.query<TeamMember[]>(`${ROWS} WHERE o."id" = $1`, [id]);
    if (!row) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such operator." });
    }
    return this.held(row);
  }

  private held(row: TeamMember): TeamMember {
    const permissions = permissionsOf(row.role, row.permissions);
    return { ...row, permissions, ready: row.ready || this.sso.enabled };
  }

  /** Made now, so that opening the link twice shows the same key. */
  private newSecret(): string {
    return seal(newSecret(), this.serverSecret);
  }

  private async welcome(member: TeamMember, token: string | null, by: string): Promise<Welcome> {
    // After the `#`, so that it is in no server's log.
    const link = token === null ? null : `${this.adminSite}/welcome#${token}`;
    if (!this.mail.available()) return { member, link, emailed: false };
    try {
      await this.mail.send({
        to: member.email,
        subject: "Your access to Lab Admin",
        ...writeLetter({
          heading: "Your access to Lab Admin",
          name: member.name,
          lines: [
            `${by} has given you access to the site the platform is run from.`,
            link === null
              ? "Sign in there with your company account."
              : "You will choose a password and add this account to an authenticator app on your phone.",
          ],
          action: link
            ? { label: "Set up your sign-in", url: link }
            : { label: "Open Lab Admin", url: this.adminSite },
          after: link ? ["The link works for 3 days. Do not pass it on."] : [],
        }),
      });
      return { member, link, emailed: true };
    } catch (error) {
      this.logger.warn(`Somebody added to the team was not emailed: ${String(error)}`);
      return { member, link, emailed: false };
    }
  }
}

const EXPIRES = (token: string) =>
  `CASE WHEN ${token}::varchar IS NULL THEN NULL
        ELSE now() + interval '${String(LINK_HOURS)} hours' END`;

const newToken = () => randomBytes(32).toString("base64url");

/** An owner's list is empty in the table, so there is nothing to edit away. */
const accessOf = ({ role, permissions }: OperatorAccessDto): OperatorPermission[] =>
  role === "OWNER" ? [] : completed(permissions);

const signOutEverywhere = (manager: EntityManager, id: string) =>
  manager.query(`DELETE FROM "platform_sessions" WHERE "operator_id" = $1`, [id]);
