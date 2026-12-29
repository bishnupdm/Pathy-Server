import { createHash, randomBytes } from "node:crypto";

import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";

import { PasswordService } from "../auth/password.service.js";
import { SignInThrottleService, tooManyAttempts } from "../auth/sign-in-throttle.service.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { writeLetter } from "../common/mail/letter.js";
import { MailService } from "../common/mail/mail.service.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import { User } from "../users/entities/user.entity.js";
import { AgreementsService } from "./agreements.service.js";
import type { Agreement } from "./agreements.service.js";
import type { NewLaboratoryDto } from "./dto/platform.dto.js";
import { OperatorsService } from "./operators.service.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";
import { provisionLaboratory } from "./provision-laboratory.js";

const SIGNUP_HOURS = 24;
const INVITATION_HOURS = 7 * 24;

/** In fifteen minutes. The last one covers everybody, and caps the email bill. */
const PER_EMAIL = 3;
const PER_ADDRESS = 10;
const ALTOGETHER = 60;

export interface Invitation {
  id: string;
  labName: string;
  ownerName: string;
  email: string;
  phone: string | null;
  expired: boolean;
  createdAt: Date;
}

interface SignupRow {
  id: string;
  lab_name: string;
  owner_name: string;
  email: string;
  phone: string | null;
  invited_by: string | null;
}

/**
 * How a laboratory comes to exist (docs/SAAS_PLAN.md §4.6).
 *
 * Asking for one only sends an email. Opening the link proves the address, and
 * only then is anything created. **The password is chosen there and not on the
 * form**: otherwise somebody could sign up with another person's address, and
 * that person opening the link would create an account whose password the
 * first one knows.
 */
@Injectable()
export class SignupsService {
  private readonly logger = new Logger(SignupsService.name);
  private readonly platform: AppEnvironment["platform"];
  private readonly webBaseUrl: string;
  private readonly countAddresses: boolean;

  constructor(
    private readonly dataSource: DataSource,
    private readonly passwords: PasswordService,
    private readonly throttle: SignInThrottleService,
    private readonly mail: MailService,
    private readonly operators: OperatorsService,
    private readonly log: PlatformLogService,
    private readonly agreements: AgreementsService,
    config: ConfigService,
  ) {
    const environment = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
    this.platform = environment.platform;
    this.webBaseUrl = environment.safety.webBaseUrl;
    this.countAddresses = environment.safety.trustProxyHops > 0;
  }

  /** Whether the public form is open. */
  open(): boolean {
    return this.platform.signupEnabled && this.canEmail();
  }

  private canEmail(): boolean {
    return this.mail.available() && this.webBaseUrl !== "";
  }

  // ------------------------------------------------------------- the public form

  /** Says nothing about whether the address already has an account. */
  async request(dto: NewLaboratoryDto, ipAddress: string | null): Promise<void> {
    if (!this.open()) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: "Signing up is not open at the moment.",
      });
    }
    if (this.countAddresses && ipAddress !== null) {
      await this.limit(`signup-ip:${ipAddress}`, PER_ADDRESS);
    }
    await this.limit(`signup:${digest(dto.email)}`, PER_EMAIL);
    await this.limit("signup-all", ALTOGETHER);

    const token = newToken();
    const id = await this.insert(dto, token, SIGNUP_HOURS, null);
    await this.sendLink(id, dto, token, SIGNUP_HOURS);
  }

  private async limit(key: string, most: number): Promise<void> {
    const attempt = await this.throttle.attempt(key, most);
    if (!attempt.allowed) throw tooManyAttempts(attempt.minutesLeft);
  }

  /** What the page behind the link shows before anything is created. */
  async read(token: string): Promise<{
    labName: string;
    ownerName: string;
    email: string;
    hasAccount: boolean;
    agreements: Agreement[];
  }> {
    const rows = await this.dataSource.query<
      { lab_name: string; owner_name: string; email: string; has_account: boolean }[]
    >(
      `SELECT s."lab_name", s."owner_name", s."email",
              EXISTS (SELECT 1 FROM "users" u WHERE u."email" = s."email") AS "has_account"
         FROM "lab_signups" s
        WHERE s."token_hash" = $1 AND s."used_at" IS NULL AND s."cancelled_at" IS NULL
          AND s."expires_at" > now()`,
      [digest(token)],
    );
    const found = rows[0];
    if (!found) throw spent();
    return {
      labName: found.lab_name,
      ownerName: found.owner_name,
      email: found.email,
      hasAccount: found.has_account,
      agreements: await this.agreements.current(),
    };
  }

  /** The link was opened and confirmed: create the laboratory. */
  async complete(
    token: string,
    password: string | undefined,
    accepted: readonly string[],
    ipAddress: string | null,
  ): Promise<{ email: string; waitingForApproval: boolean }> {
    await this.read(token);
    // Hashed before the transaction: it is slow, and holds a lock otherwise.
    const passwordHash = password === undefined ? null : await this.passwords.hash(password);

    const done = await this.dataSource.transaction(async (manager) => {
      const rows = await manager.query<SignupRow[]>(
        `SELECT "id", "lab_name", "owner_name", "email", "phone", "invited_by"
           FROM "lab_signups"
          WHERE "token_hash" = $1 AND "used_at" IS NULL AND "cancelled_at" IS NULL
            AND "expires_at" > now()
            FOR UPDATE`,
        [digest(token)],
      );
      const signup = rows[0];
      if (!signup) throw spent();

      // Two laboratories opened at once by one new address would each find no
      // account and each create one.
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [signup.email]);

      const users = manager.getRepository(User);
      let owner = await users.findOne({ where: { email: signup.email } });
      if (owner && owner.status !== "ACTIVE") throw spent();
      if (!owner) {
        if (passwordHash === null) {
          throw new BadRequestException({
            code: ApiErrorCode.VALIDATION_FAILED,
            message: "Choose a password.",
          });
        }
        owner = await users.save({
          email: signup.email,
          name: signup.owner_name,
          phone: signup.phone,
          passwordHash,
          status: "ACTIVE" as const,
        });
      }

      const waits = signup.invited_by === null && this.platform.signupNeedsApproval;
      const { tenant } = await provisionLaboratory(manager, {
        name: signup.lab_name,
        ownerUserId: owner.id,
        status: waits ? "PENDING" : "ACTIVE",
        // A trial starts when the laboratory can be used, not while it waits.
        trialEndsAt: waits ? null : this.trialEnd(),
      });
      await this.agreements.accept(
        manager,
        tenant.id,
        { userId: owner.id, name: owner.name, email: owner.email, ipAddress },
        accepted,
      );
      await manager.query(
        `UPDATE "lab_signups" SET "used_at" = now(), "tenant_id" = $2 WHERE "id" = $1`,
        [signup.id, tenant.id],
      );
      await this.log.record(
        manager,
        { operatorId: null, name: signup.owner_name, ipAddress },
        "laboratory.opened",
        { tenantId: tenant.id, subject: tenant.name },
      );
      return { signup, waits };
    });

    if (done.waits) this.tellOperators(done.signup);
    return { email: done.signup.email, waitingForApproval: done.waits };
  }

  trialEnd(): Date {
    return new Date(Date.now() + this.platform.trialDays * 86_400_000);
  }

  // -------------------------------------------------------------- the admin site

  async invite(actor: Actor, dto: NewLaboratoryDto): Promise<Invitation> {
    this.assertCanEmail();
    const token = newToken();
    const id = await this.insert(dto, token, INVITATION_HOURS, actor);
    await this.sendLink(id, dto, token, INVITATION_HOURS);
    const created = (await this.invitations()).find((row) => row.id === id);
    if (!created) throw noInvitation();
    return created;
  }

  /** Invitations nobody has opened. Unopened public signups are not listed. */
  async invitations(): Promise<Invitation[]> {
    return this.dataSource.query<Invitation[]>(
      `SELECT "id", "lab_name" AS "labName", "owner_name" AS "ownerName", "email", "phone",
              "expires_at" <= now() AS "expired", "created_at" AS "createdAt"
         FROM "lab_signups"
        WHERE "invited_by" IS NOT NULL AND "used_at" IS NULL AND "cancelled_at" IS NULL
        ORDER BY "created_at" DESC LIMIT 100`,
    );
  }

  /** A new link. The one sent before stops working. */
  async sendAgain(actor: Actor, id: string): Promise<void> {
    this.assertCanEmail();
    const token = newToken();
    const signup = await this.dataSource.transaction(async (manager) => {
      const [rows] = await manager.query<[SignupRow[], number]>(
        `UPDATE "lab_signups"
            SET "token_hash" = $2, "expires_at" = now() + make_interval(hours => $3)
          WHERE "id" = $1 AND "invited_by" IS NOT NULL
            AND "used_at" IS NULL AND "cancelled_at" IS NULL
          RETURNING "id", "lab_name", "owner_name", "email", "phone", "invited_by"`,
        [id, digest(token), INVITATION_HOURS],
      );
      const found = rows[0];
      if (!found) throw noInvitation();
      await this.log.record(manager, actor, "invitation.sent-again", { subject: found.lab_name });
      return found;
    });
    await this.email(
      { labName: signup.lab_name, ownerName: signup.owner_name, email: signup.email },
      token,
      INVITATION_HOURS,
    );
  }

  async cancel(actor: Actor, id: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const [rows] = await manager.query<[{ lab_name: string }[], number]>(
        `UPDATE "lab_signups" SET "cancelled_at" = now()
          WHERE "id" = $1 AND "invited_by" IS NOT NULL
            AND "used_at" IS NULL AND "cancelled_at" IS NULL
          RETURNING "lab_name"`,
        [id],
      );
      if (!rows[0]) throw noInvitation();
      await this.log.record(manager, actor, "invitation.cancelled", { subject: rows[0].lab_name });
    });
  }

  // --------------------------------------------------------------------- helpers

  private async insert(
    dto: NewLaboratoryDto,
    token: string,
    hours: number,
    actor: Actor | null,
  ): Promise<string> {
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.query<{ id: string }[]>(
        `INSERT INTO "lab_signups"
           ("lab_name", "owner_name", "email", "phone", "token_hash", "expires_at", "invited_by")
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(hours => $6), $7)
         RETURNING "id"`,
        [
          dto.labName,
          dto.ownerName,
          dto.email,
          dto.phone,
          digest(token),
          hours,
          actor?.operatorId ?? null,
        ],
      );
      if (actor) {
        await this.log.record(manager, actor, "laboratory.invited", {
          subject: dto.labName,
          detail: dto.email,
        });
      }
      return rows[0]?.id ?? "";
    });
  }

  /** A link nobody received is of no use to anybody, so its row goes too. */
  private async sendLink(
    id: string,
    to: NewLaboratoryDto,
    token: string,
    hours: number,
  ): Promise<void> {
    try {
      await this.email(to, token, hours);
    } catch (error) {
      await this.dataSource.query(`DELETE FROM "lab_signups" WHERE "id" = $1`, [id]);
      throw error;
    }
  }

  private async email(
    to: { labName: string; ownerName: string; email: string },
    token: string,
    hours: number,
  ): Promise<void> {
    try {
      await this.mail.send({
        to: to.email,
        subject: `Finish setting up ${to.labName}`,
        ...writeLetter({
          heading: `Finish setting up ${to.labName}`,
          name: to.ownerName,
          lines: ["One step is left: confirm this email address and choose a password."],
          action: {
            label: "Finish setting up",
            // After the `#`, so no server or proxy ever logs it.
            url: `${this.webBaseUrl}/signup/finish#${token}`,
          },
          after: [
            `The link works once, for ${hours > 48 ? `${String(hours / 24)} days` : `${String(hours)} hours`}.`,
            "If you did not expect this, ignore this email and nothing is created.",
          ],
        }),
      });
    } catch (error) {
      this.logger.error(
        "A signup email could not be sent",
        error instanceof Error ? error.stack : String(error),
      );
      throw new ServiceUnavailableException({
        code: ApiErrorCode.SERVICE_UNAVAILABLE,
        message: "The email could not be sent. Check the address and try again.",
      });
    }
  }

  /** Never fails the signup: the laboratory is in the list either way. */
  private tellOperators(signup: SignupRow): void {
    void this.operators
      .emailsOf("laboratories:manage")
      .then(async (to) => {
        if (to.length === 0 || !this.mail.available()) return;
        const adminSite = this.platform.adminOrigins[0];
        await this.mail.send({
          to,
          subject: `Waiting for approval: ${signup.lab_name}`,
          ...writeLetter({
            heading: `${signup.lab_name} is waiting for approval`,
            lines: [
              "A laboratory has signed up. Its owner cannot work in it until you approve it.",
            ],
            facts: [
              { label: "Owner", value: signup.owner_name },
              { label: "Email", value: signup.email },
              { label: "Telephone", value: signup.phone ?? "Not given" },
            ],
            action: adminSite ? { label: "Open the admin site", url: adminSite } : undefined,
          }),
        });
      })
      .catch((error: unknown) => {
        this.logger.warn(`Operators were not emailed about a signup: ${String(error)}`);
      });
  }

  private assertCanEmail(): void {
    if (this.canEmail()) return;
    throw new ServiceUnavailableException({
      code: ApiErrorCode.SERVICE_UNAVAILABLE,
      message: "This server cannot send email yet, and the owner needs a link. Set up SMTP first.",
    });
  }
}

const newToken = (): string => randomBytes(32).toString("base64url");
const digest = (value: string): string => createHash("sha256").update(value).digest("hex");
const spent = () =>
  new BadRequestException({
    code: ApiErrorCode.VALIDATION_FAILED,
    message: "This link has expired or was already used.",
  });
const noInvitation = () =>
  new NotFoundException({
    code: ApiErrorCode.NOT_FOUND,
    message: "That invitation was already opened or cancelled.",
  });
