import { createHash, randomBytes } from "node:crypto";

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, IsNull, Not, Repository } from "typeorm";

import { AuditService } from "../audit/audit.service.js";
import type { AuditOrigin } from "../audit/audit.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { writeLetter } from "../common/mail/letter.js";
import { MailService } from "../common/mail/mail.service.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import { User } from "../users/entities/user.entity.js";
import { PasswordReset } from "./entities/password-reset.entity.js";
import { Session } from "./entities/session.entity.js";
import {
  base32,
  matchingStep,
  newRecoveryCodes,
  newSecret,
  recoveryHash,
  seal,
  setupUri,
  unseal,
} from "./one-time-code.js";
import { PasswordService } from "./password.service.js";
import { SignInThrottleService, tooManyAttempts } from "./sign-in-throttle.service.js";

const RESET_MINUTES = 30;
const RESET_EMAILS = 3;
/** What a "forgot password" answer always takes, whether or not it sent one. */
const RESET_ANSWER_MS = 1_500;
const ISSUER = "Lab Management";

export interface TwoStepStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
}

/** Passwords and two-step sign-in (docs/API.md §9.1). */
@Injectable()
export class CredentialsService {
  private readonly logger = new Logger(CredentialsService.name);
  private readonly serverSecret: string;
  private readonly webBaseUrl: string;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(PasswordReset) private readonly resets: Repository<PasswordReset>,
    private readonly dataSource: DataSource,
    private readonly passwords: PasswordService,
    private readonly throttle: SignInThrottleService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    const environment = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
    this.serverSecret = environment.auth.jwtSecret;
    this.webBaseUrl = environment.safety.webBaseUrl;
  }

  // --------------------------------------------------------------- password

  /** Change your own. Every other device is signed out; this one is not. */
  async changePassword(
    userId: string,
    sessionId: string,
    current: string,
    next: string,
    origin: AuditOrigin,
  ): Promise<void> {
    const user = await this.confirmed(userId, current);
    if (current === next) throw refused("Choose a password different from your current one.");

    await this.setPassword(user, next, { keepSessionId: sessionId });
    await this.audit.recordAccount(user, "password.change", origin);
  }

  /**
   * An administrator's reset (`MembersService.resetPassword`).
   *
   * It turns two-step sign-in off as well: a lost phone is the usual reason
   * somebody is asking, and they can turn it on again once they are in.
   */
  async overridePassword(userId: string, next: string): Promise<void> {
    const user = await this.users.findOneOrFail({ where: { id: userId } });
    await this.setPassword(user, next, { clearTwoStep: true });
  }

  resetAvailable(): boolean {
    return this.mail.available() && this.webBaseUrl !== "";
  }

  /**
   * Email a reset link, if there is anybody to email.
   *
   * The answer is the same and takes the same time either way, so it cannot
   * be used to find out who has an account.
   */
  async requestReset(email: string): Promise<void> {
    await Promise.all([
      new Promise((resolve) => setTimeout(resolve, RESET_ANSWER_MS)),
      this.sendReset(email).catch((error: unknown) => {
        this.logger.error(
          "A password reset email could not be sent",
          error instanceof Error ? error.stack : String(error),
        );
      }),
    ]);
  }

  private async sendReset(email: string): Promise<void> {
    if (!this.resetAvailable()) return;

    const user = await this.users.findOne({ where: { email } });
    if (user?.status !== "ACTIVE") return;
    if (!(await this.throttle.attempt(`reset:${user.id}`, RESET_EMAILS)).allowed) return;

    const token = randomBytes(32).toString("base64url");
    await this.resets.insert({
      userId: user.id,
      tokenHash: digest(token),
      expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000),
    });

    await this.mail.send({
      to: user.email,
      subject: "Reset your password",
      ...writeLetter({
        heading: "Choose a new password",
        name: user.name,
        lines: ["Somebody asked for a new password for this email address."],
        action: {
          label: "Choose a new password",
          // After the `#`, so no server or proxy ever logs it.
          url: `${this.webBaseUrl}/reset-password#${token}`,
        },
        after: [
          `The link works once, for ${String(RESET_MINUTES)} minutes.`,
          "If this was not you, ignore this email. Your password has not changed.",
        ],
      }),
    });
  }

  async completeReset(token: string, next: string, origin: AuditOrigin): Promise<void> {
    // Hashed first: it is the slow part, and a refusal takes as long.
    const passwordHash = await this.passwords.hash(next);

    // One statement, so a link opened twice is used once.
    const [rows] = await this.dataSource.query<[{ user_id: string }[], number]>(
      `UPDATE "password_resets" SET "used_at" = now()
        WHERE "token_hash" = $1 AND "used_at" IS NULL AND "expires_at" > now()
        RETURNING "user_id"`,
      [digest(token)],
    );
    const userId = rows[0]?.user_id;
    const user = userId ? await this.users.findOne({ where: { id: userId } }) : null;
    if (user?.status !== "ACTIVE") {
      throw refused("This link has expired or was already used. Ask for a new one.");
    }

    await this.storePassword(user, passwordHash, {});
    await this.audit.recordAccount(user, "password.reset", origin);
  }

  private async setPassword(
    user: User,
    next: string,
    options: { keepSessionId?: string; clearTwoStep?: boolean },
  ): Promise<void> {
    await this.storePassword(user, await this.passwords.hash(next), options);
  }

  /** A changed password ends every session and link made under the old one. */
  private async storePassword(
    user: User,
    passwordHash: string,
    options: { keepSessionId?: string; clearTwoStep?: boolean },
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager.update(
        User,
        { id: user.id },
        { passwordHash, ...(options.clearTwoStep ? NO_TWO_STEP : {}) },
      );
      await manager.update(
        Session,
        {
          userId: user.id,
          revokedAt: IsNull(),
          ...(options.keepSessionId ? { id: Not(options.keepSessionId) } : {}),
        },
        { revokedAt: new Date() },
      );
      await manager.update(
        PasswordReset,
        { userId: user.id, usedAt: IsNull() },
        { usedAt: new Date() },
      );
    });
    await this.throttle.clear(user.email);
  }

  // --------------------------------------------------------------- two-step

  async twoStepStatus(userId: string): Promise<TwoStepStatus> {
    const user = await this.users.findOneOrFail({ where: { id: userId } });
    const enabled = user.otpEnabledAt !== null;
    return { enabled, recoveryCodesLeft: enabled ? user.otpRecoveryHashes.length : 0 };
  }

  /** Nothing is required at sign-in until `enableTwoStep` proves a code. */
  async beginTwoStep(userId: string, password: string): Promise<{ secret: string; uri: string }> {
    const user = await this.confirmed(userId, password);
    if (user.otpEnabledAt !== null) throw alreadyOn();

    const secret = newSecret();
    await this.users.update(
      { id: userId, otpEnabledAt: IsNull() },
      { otpSecret: seal(secret, this.serverSecret), otpLastStep: null },
    );
    return { secret: base32(secret), uri: setupUri(secret, ISSUER, user.email) };
  }

  /** The recovery codes are returned once and kept only as digests. */
  async enableTwoStep(
    userId: string,
    code: string,
    origin: AuditOrigin,
  ): Promise<{ recoveryCodes: string[] }> {
    const user = await this.users.findOneOrFail({ where: { id: userId } });
    if (user.otpEnabledAt !== null) throw alreadyOn();
    await this.limit(userId);
    if (!(await this.usesAppCode(user, code))) {
      throw refused("That code is not right. Check the time on your phone and try again.");
    }

    const recoveryCodes = newRecoveryCodes();
    await this.users.update(
      { id: userId },
      { otpEnabledAt: new Date(), otpRecoveryHashes: recoveryCodes.map(recoveryHash) },
    );
    await this.throttle.forget(confirmKey(userId));
    await this.audit.recordAccount(user, "two-step.on", origin);
    return { recoveryCodes };
  }

  async disableTwoStep(userId: string, password: string, origin: AuditOrigin): Promise<void> {
    const user = await this.confirmed(userId, password);
    await this.users.update({ id: userId }, NO_TWO_STEP);
    if (user.otpEnabledAt !== null) await this.audit.recordAccount(user, "two-step.off", origin);
  }

  /** The second step of a sign-in: an app code, or one recovery code. */
  async passesTwoStep(user: User, code: string, origin: AuditOrigin): Promise<boolean> {
    const typed = code.trim();
    if (/^\d{6}$/.test(typed.replace(/\s/g, ""))) return this.usesAppCode(user, typed);

    const hash = recoveryHash(typed);
    const [rows] = await this.dataSource.query<[unknown[], number]>(
      `UPDATE "users"
          SET "otp_recovery_hashes" = array_remove("otp_recovery_hashes", $2::text)
        WHERE "id" = $1 AND $2::text = ANY("otp_recovery_hashes")
        RETURNING "id"`,
      [user.id, hash],
    );
    if (rows.length === 0) return false;

    await this.audit.recordAccount(user, "two-step.recovery-code", origin);
    return true;
  }

  /** A code is good once: one read over a shoulder is already spent. */
  private async usesAppCode(user: User, code: string): Promise<boolean> {
    const secret = user.otpSecret === null ? null : unseal(user.otpSecret, this.serverSecret);
    if (secret === null) return false;

    const step = matchingStep(secret, code.replace(/\s/g, ""));
    if (step === null) return false;

    const [rows] = await this.dataSource.query<[unknown[], number]>(
      `UPDATE "users" SET "otp_last_step" = $2
        WHERE "id" = $1 AND ("otp_last_step" IS NULL OR "otp_last_step" < $2)
        RETURNING "id"`,
      [user.id, step],
    );
    return rows.length > 0;
  }

  // ---------------------------------------------------------------- helpers

  /**
   * The caller, having typed their password again.
   *
   * A wrong one is 400, not 401: they are signed in, and a 401 would send the
   * browser off to refresh a session there is nothing wrong with.
   */
  async confirmed(userId: string, password: string): Promise<User> {
    await this.limit(userId);
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException({ code: ApiErrorCode.UNAUTHENTICATED });
    if (!(await this.passwords.verify(password, user.passwordHash))) {
      throw refused("Your current password is not right.");
    }
    await this.throttle.forget(confirmKey(userId));
    return user;
  }

  private async limit(userId: string): Promise<void> {
    const attempt = await this.throttle.attempt(confirmKey(userId));
    if (!attempt.allowed) throw tooManyAttempts(attempt.minutesLeft);
  }
}

const NO_TWO_STEP = {
  otpSecret: null,
  otpEnabledAt: null,
  otpLastStep: null,
  otpRecoveryHashes: [] as string[],
};

const digest = (token: string): string => createHash("sha256").update(token).digest("hex");
const confirmKey = (userId: string): string => `confirm:${userId}`;
const refused = (message: string) =>
  new BadRequestException({ code: ApiErrorCode.VALIDATION_FAILED, message });
const alreadyOn = () =>
  new ConflictException({
    code: ApiErrorCode.CONFLICT,
    message: "Two-step sign-in is already on.",
  });
