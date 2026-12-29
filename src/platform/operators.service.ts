import { createHash, randomBytes } from "node:crypto";

import { ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";

import { matchingStep, unseal } from "../auth/one-time-code.js";
import { PasswordService } from "../auth/password.service.js";
import { SignInThrottleService, tooManyAttempts } from "../auth/sign-in-throttle.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import { permissionsOf } from "./operator-access.js";
import type { OperatorPermission, OperatorRole } from "./operator-access.js";
import { PlatformLogService } from "./platform-log.service.js";
import { SsoService } from "./sso.service.js";

/** A working day. There is no renewal: signing in again takes a code. */
const SESSION_HOURS = 12;

/** With single sign-on there is no code to ask for, so a recent sign-in stands in for it. */
const RECENT_MINUTES = 10;

export interface Operator {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: OperatorRole;
  /** Everything there is, for an owner. */
  readonly permissions: readonly OperatorPermission[];
}

export interface OpenedSession {
  readonly operator: Operator;
  readonly token: string;
  readonly expiresAt: Date;
}

interface OperatorRow extends Operator {
  /** Null until they have used the link that asks them to choose one. */
  password_hash: string | null;
  otp_secret: string;
}

/**
 * Who may use the admin site (docs/SAAS_PLAN.md §4.1).
 *
 * Nothing here is shared with laboratory sign-in: a different table, a
 * different cookie, and no permission code, because an account owner holds
 * every code there is. The first owner is made by `operator:create` on the server,
 * and owners add everybody else (`TeamService`).
 */
@Injectable()
export class OperatorsService {
  private readonly serverSecret: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly passwords: PasswordService,
    private readonly throttle: SignInThrottleService,
    private readonly log: PlatformLogService,
    private readonly sso: SsoService,
    config: ConfigService,
  ) {
    this.serverSecret = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).auth.jwtSecret;
  }

  /** Every refusal is the same one, so none says which part was wrong. */
  async signIn(
    email: string,
    password: string,
    code: string,
    ipAddress: string | null,
  ): Promise<OpenedSession> {
    const key = `operator:${digest(email)}`;
    const attempt = await this.throttle.attempt(key);
    if (!attempt.allowed) throw tooManyAttempts(attempt.minutesLeft);

    const rows = await this.dataSource.query<OperatorRow[]>(
      `SELECT "id", "email", "name", "role", "permissions", "password_hash", "otp_secret"
         FROM "platform_operators" WHERE "email" = $1 AND "status" = 'ACTIVE'`,
      [email],
    );
    const found = rows[0];
    if (!found?.password_hash) {
      await this.passwords.burnTime(password);
      throw refused();
    }

    const actor = { operatorId: found.id, name: found.name, ipAddress };
    const passes =
      (await this.passwords.verify(password, found.password_hash)) &&
      (await this.usesCode(found, code));
    if (!passes) {
      await this.log.record(this.dataSource.manager, actor, "sign-in.failed");
      throw refused();
    }
    await this.throttle.forget(key);
    return this.open(found, ipAddress, "Password and code");
  }

  /** Their provider said who they are. Null when they are not on the team. */
  async signInAs(email: string, ipAddress: string | null): Promise<OpenedSession | null> {
    const rows = await this.dataSource.query<Operator[]>(
      `SELECT "id", "email", "name", "role", "permissions" FROM "platform_operators"
        WHERE "email" = $1 AND "status" = 'ACTIVE'`,
      [email],
    );
    return rows[0] ? this.open(rows[0], ipAddress, "Single sign-on") : null;
  }

  async open(
    { id, email, name, role, permissions }: Operator,
    ipAddress: string | null,
    how: string,
  ): Promise<OpenedSession> {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_HOURS * 3_600_000);
    await this.dataSource.transaction(async (manager) => {
      await manager.query(`DELETE FROM "platform_sessions" WHERE "expires_at" < now()`);
      await manager.query(
        `INSERT INTO "platform_sessions" ("operator_id", "token_hash", "expires_at")
         VALUES ($1, $2, $3)`,
        [id, digest(token), expiresAt],
      );
      await this.log.record(manager, { operatorId: id, name, ipAddress }, "sign-in", {
        detail: how,
      });
    });
    const operator = { id, email, name, role, permissions: permissionsOf(role, permissions) };
    return { operator, token, expiresAt };
  }

  /** Read on every request, so an operator who is retired is out at once. */
  async resolve(token: string): Promise<Operator | null> {
    const rows = await this.dataSource.query<Operator[]>(
      `SELECT o."id", o."email", o."name", o."role", o."permissions"
         FROM "platform_sessions" s
         JOIN "platform_operators" o ON o."id" = s."operator_id"
        WHERE s."token_hash" = $1 AND s."expires_at" > now() AND o."status" = 'ACTIVE'`,
      [digest(token)],
    );
    const found = rows[0];
    return found ? { ...found, permissions: permissionsOf(found.role, found.permissions) } : null;
  }

  /**
   * That it is really them, before anything that would let somebody else in. A
   * session can be stolen from a browser; the phone with their codes cannot.
   */
  async confirm(operatorId: string, token: string | null, code: string): Promise<void> {
    if (this.sso.enabled) {
      const recent = await this.dataSource.query<unknown[]>(
        `SELECT 1 FROM "platform_sessions" WHERE "operator_id" = $1 AND "token_hash" = $2
            AND "created_at" > now() - make_interval(mins => $3)`,
        [operatorId, digest(token ?? ""), RECENT_MINUTES],
      );
      if (recent.length === 0) {
        throw notConfirmed("Sign out and in again first, then do this within 10 minutes.");
      }
      return;
    }
    const key = `operator-code:${operatorId}`;
    const attempt = await this.throttle.attempt(key);
    if (!attempt.allowed) throw tooManyAttempts(attempt.minutesLeft);
    const rows = await this.dataSource.query<OperatorRow[]>(
      `SELECT "id", "otp_secret" FROM "platform_operators" WHERE "id" = $1`,
      [operatorId],
    );
    if (!rows[0] || !(await this.usesCode(rows[0], code))) {
      throw notConfirmed("That code is not right, or was already used. Wait for the next one.");
    }
    await this.throttle.forget(key);
  }

  async signOut(token: string): Promise<void> {
    await this.dataSource.query(`DELETE FROM "platform_sessions" WHERE "token_hash" = $1`, [
      digest(token),
    ]);
  }

  /** Whom to write to about something: owners, and everybody who may deal with it. */
  async emailsOf(permission: OperatorPermission): Promise<string[]> {
    const rows = await this.dataSource.query<{ email: string }[]>(
      `SELECT "email" FROM "platform_operators"
        WHERE "status" = 'ACTIVE' AND ("role" = 'OWNER' OR $1 = ANY("permissions"))`,
      [permission],
    );
    return rows.map((row) => row.email);
  }

  /** Good once, as in `CredentialsService.usesAppCode`. */
  private async usesCode(operator: OperatorRow, code: string): Promise<boolean> {
    const secret = unseal(operator.otp_secret, this.serverSecret);
    const typed = code.replace(/\s/g, "");
    // Left out altogether is as wrong as any other.
    const step = secret === null || typed.length !== 6 ? null : matchingStep(secret, typed);
    if (step === null) return false;

    const [rows] = await this.dataSource.query<[unknown[], number]>(
      `UPDATE "platform_operators" SET "otp_last_step" = $2
        WHERE "id" = $1 AND ("otp_last_step" IS NULL OR "otp_last_step" < $2)
        RETURNING "id"`,
      [operator.id, step],
    );
    return rows.length > 0;
  }
}

export const digest = (value: string): string => createHash("sha256").update(value).digest("hex");
const notConfirmed = (message: string) =>
  new ForbiddenException({ code: ApiErrorCode.FORBIDDEN, message });
const refused = () =>
  new UnauthorizedException({
    code: ApiErrorCode.UNAUTHENTICATED,
    message: "The email, password or code is not right.",
  });
