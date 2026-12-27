import { createHash, randomBytes } from "node:crypto";

import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";

import { matchingStep, unseal } from "../auth/one-time-code.js";
import { PasswordService } from "../auth/password.service.js";
import { SignInThrottleService, tooManyAttempts } from "../auth/sign-in-throttle.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import { PlatformLogService } from "./platform-log.service.js";

/** A working day. There is no renewal: signing in again takes a code. */
const SESSION_HOURS = 12;

export const OPERATOR_ROLES = ["OWNER", "SUPPORT", "BILLING", "VIEWER"] as const;
export type OperatorRole = (typeof OPERATOR_ROLES)[number];

export interface Operator {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: OperatorRole;
}

export interface OpenedSession {
  readonly operator: Operator;
  readonly token: string;
  readonly expiresAt: Date;
}

interface OperatorRow extends Operator {
  password_hash: string;
  otp_secret: string;
}

/**
 * Who may use the admin site (docs/SAAS_PLAN.md §4.1).
 *
 * Nothing here is shared with laboratory sign-in: a different table, a
 * different cookie, and no permission code, because an account owner holds
 * every code there is. Operators are made by `operator:create` on the server.
 */
@Injectable()
export class OperatorsService {
  private readonly serverSecret: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly passwords: PasswordService,
    private readonly throttle: SignInThrottleService,
    private readonly log: PlatformLogService,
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
      `SELECT "id", "email", "name", "role", "password_hash", "otp_secret"
         FROM "platform_operators" WHERE "email" = $1 AND "status" = 'ACTIVE'`,
      [email],
    );
    const found = rows[0];
    if (!found) {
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
      `SELECT "id", "email", "name", "role" FROM "platform_operators"
        WHERE "email" = $1 AND "status" = 'ACTIVE'`,
      [email],
    );
    return rows[0] ? this.open(rows[0], ipAddress, "Single sign-on") : null;
  }

  private async open(
    { id, email, name, role }: Operator,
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
    return { operator: { id, email, name, role }, token, expiresAt };
  }

  /** Read on every request, so an operator who is retired is out at once. */
  async resolve(token: string): Promise<Operator | null> {
    const rows = await this.dataSource.query<Operator[]>(
      `SELECT o."id", o."email", o."name", o."role"
         FROM "platform_sessions" s
         JOIN "platform_operators" o ON o."id" = s."operator_id"
        WHERE s."token_hash" = $1 AND s."expires_at" > now() AND o."status" = 'ACTIVE'`,
      [digest(token)],
    );
    return rows[0] ?? null;
  }

  async signOut(token: string): Promise<void> {
    await this.dataSource.query(`DELETE FROM "platform_sessions" WHERE "token_hash" = $1`, [
      digest(token),
    ]);
  }

  async activeEmails(): Promise<string[]> {
    const rows = await this.dataSource.query<{ email: string }[]>(
      `SELECT "email" FROM "platform_operators" WHERE "status" = 'ACTIVE'`,
    );
    return rows.map((row) => row.email);
  }

  /** Good once, as in `CredentialsService.usesAppCode`. */
  private async usesCode(operator: OperatorRow, code: string): Promise<boolean> {
    const secret = unseal(operator.otp_secret, this.serverSecret);
    const step = secret === null ? null : matchingStep(secret, code.replace(/\s/g, ""));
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

const digest = (value: string): string => createHash("sha256").update(value).digest("hex");
const refused = () =>
  new UnauthorizedException({
    code: ApiErrorCode.UNAUTHENTICATED,
    message: "The email, password or code is not right.",
  });
