import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { base32, matchingStep, newSecret, seal, setupUri, unseal } from "../auth/one-time-code.js";
import { PasswordService } from "../auth/password.service.js";
import { SignInThrottleService, tooManyAttempts } from "../auth/sign-in-throttle.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import type { OwnAuthenticatorDto, OwnPasswordDto, SetupDto } from "./dto/team.dto.js";
import { digest, OperatorsService } from "./operators.service.js";
import type { OpenedSession, Operator } from "./operators.service.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";

/** What an authenticator app is given: a picture to scan, or a key to type. */
export interface Authenticator {
  secret: string;
  uri: string;
}

export interface OwnSession {
  id: string;
  openedAt: Date;
  endsAt: Date;
  current: boolean;
}

interface Waiting extends Operator {
  otp_secret: string;
}

/** What an operator does about their own sign-in: the first time, and later. */
@Injectable()
export class OperatorAccountService {
  private readonly serverSecret: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly operators: OperatorsService,
    private readonly passwords: PasswordService,
    private readonly throttle: SignInThrottleService,
    private readonly log: PlatformLogService,
    config: ConfigService,
  ) {
    this.serverSecret = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).auth.jwtSecret;
  }

  // ------------------------------------------------------- the link an owner sent

  async readLink(token: string): Promise<{ name: string; email: string } & Authenticator> {
    const found = await this.waiting(this.dataSource.manager, token);
    const secret = this.open(found.otp_secret);
    return { name: found.name, email: found.email, ...forApp(secret, found.email) };
  }

  /** The code shows that the app works before anything depends on it. */
  async useLink(dto: SetupDto, ipAddress: string | null): Promise<OpenedSession> {
    const passwordHash = await this.passwords.hash(dto.password);
    const operator = await this.dataSource.transaction(async (manager) => {
      const found = await this.waiting(manager, dto.token, "FOR UPDATE");
      const step = this.stepOf(this.open(found.otp_secret), dto.code);
      await manager.query(
        `UPDATE "platform_operators"
            SET "password_hash" = $2, "otp_last_step" = $3, "setup_token_hash" = NULL,
                "setup_expires_at" = NULL
          WHERE "id" = $1`,
        [found.id, passwordHash, step],
      );
      const actor = { operatorId: found.id, name: found.name, ipAddress };
      await this.log.record(manager, actor, "operator.ready", { subject: found.name });
      return found;
    });
    return this.operators.open(operator, ipAddress, "First sign-in");
  }

  private async waiting(manager: EntityManager, token: string, lock = ""): Promise<Waiting> {
    const [found] = await manager.query<Waiting[]>(
      `SELECT "id", "email", "name", "role", "permissions", "otp_secret"
         FROM "platform_operators"
        WHERE "setup_token_hash" = $1 AND "setup_expires_at" > now() AND "status" = 'ACTIVE'
        ${lock}`,
      [digest(token)],
    );
    if (!found) {
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "This link was used already, or is more than 3 days old. Ask for a new one.",
      });
    }
    return found;
  }

  // -------------------------------------------------------------------- later on

  sessions(operatorId: string, token: string | null): Promise<OwnSession[]> {
    return this.dataSource.query<OwnSession[]>(
      `SELECT "id", "created_at" AS "openedAt", "expires_at" AS "endsAt",
              "token_hash" = $2 AS "current"
         FROM "platform_sessions" WHERE "operator_id" = $1 AND "expires_at" > now()
        ORDER BY "token_hash" = $2 DESC, "created_at" DESC`,
      [operatorId, digest(token ?? "")],
    );
  }

  async signOutOthers(actor: Actor, token: string | null): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await endOthers(manager, actor, token);
      await this.log.record(manager, actor, "account.signed-out");
    });
  }

  async rename(actor: Actor, name: string): Promise<void> {
    if (name === actor.name) return;
    await this.dataSource.transaction(async (manager) => {
      await manager.query(`UPDATE "platform_operators" SET "name" = $2 WHERE "id" = $1`, [
        actor.operatorId,
        name,
      ]);
      await this.log.record(manager, actor, "account.name", { detail: `Now ${name}` });
    });
  }

  async changePassword(actor: Actor, token: string | null, dto: OwnPasswordDto): Promise<void> {
    await this.checkPassword(actor, dto.current);
    const passwordHash = await this.passwords.hash(dto.password);
    await this.dataSource.transaction(async (manager) => {
      await manager.query(`UPDATE "platform_operators" SET "password_hash" = $2 WHERE "id" = $1`, [
        actor.operatorId,
        passwordHash,
      ]);
      await endOthers(manager, actor, token);
      await this.log.record(manager, actor, "account.password");
    });
  }

  /** Nothing is kept yet: what the app was given comes back with its first code. */
  newAuthenticator(email: string): Authenticator & { sealed: string } {
    const secret = newSecret();
    return { ...forApp(secret, email), sealed: seal(secret, this.serverSecret) };
  }

  async changeAuthenticator(
    actor: Actor,
    token: string | null,
    dto: OwnAuthenticatorDto,
  ): Promise<void> {
    await this.checkPassword(actor, dto.current);
    const step = this.stepOf(this.open(dto.sealed), dto.code);
    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `UPDATE "platform_operators" SET "otp_secret" = $2, "otp_last_step" = $3 WHERE "id" = $1`,
        [actor.operatorId, dto.sealed, step],
      );
      await endOthers(manager, actor, token);
      await this.log.record(manager, actor, "account.authenticator");
    });
  }

  private async checkPassword(actor: Actor, password: string): Promise<void> {
    const key = `operator-password:${actor.operatorId ?? ""}`;
    const attempt = await this.throttle.attempt(key);
    if (!attempt.allowed) throw tooManyAttempts(attempt.minutesLeft);
    const [row] = await this.dataSource.query<{ password_hash: string | null }[]>(
      `SELECT "password_hash" FROM "platform_operators" WHERE "id" = $1`,
      [actor.operatorId],
    );
    if (!row?.password_hash || !(await this.passwords.verify(password, row.password_hash))) {
      throw wrong("That is not your password.");
    }
    await this.throttle.forget(key);
  }

  private stepOf(secret: Buffer, code: string): number {
    const step = matchingStep(secret, code.replace(/\s/g, ""));
    if (step === null) throw wrong("That code is not right. Type the one the app shows now.");
    return step;
  }

  private open(sealed: string): Buffer {
    const secret = unseal(sealed, this.serverSecret);
    if (secret === null) throw wrong("This page is too old. Start again.");
    return secret;
  }
}

const forApp = (secret: Buffer, email: string): Authenticator => ({
  secret: base32(secret),
  uri: setupUri(secret, "Lab Admin", email),
});

const endOthers = (manager: EntityManager, actor: Actor, token: string | null) =>
  manager.query(`DELETE FROM "platform_sessions" WHERE "operator_id" = $1 AND "token_hash" <> $2`, [
    actor.operatorId,
    digest(token ?? ""),
  ]);

/** Never 401: the admin site takes that for a session that ended. */
const wrong = (message: string) =>
  new BadRequestException({ code: ApiErrorCode.VALIDATION_FAILED, message });
