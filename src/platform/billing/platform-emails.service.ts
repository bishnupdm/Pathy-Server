import { Injectable, Logger } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { readLetter, writeLetter } from "../../common/mail/letter.js";
import type { Letter } from "../../common/mail/letter.js";
import { MailService } from "../../common/mail/mail.service.js";

const TRIES = 5;
const AT_ONCE = 20;
/** A pass goes on this long at most: a host may stop a request after a minute. */
const PASS_MS = 40_000;
/** A reminder three days late is worse than none. */
const TOO_LATE = "3 days";

export interface PlatformEmail {
  /** What it is about, in a form that comes out the same every time. */
  readonly about: string;
  readonly tenantId: string | null;
  readonly to: string;
  readonly subject: string;
  /** The subject is its heading. */
  readonly letter: Omit<Letter, "heading" | "brand">;
}

/**
 * Email to laboratory owners, sent after the work it is about has been saved.
 *
 * The table is the queue as well as the record, as `report_deliveries` is.
 */
@Injectable()
export class PlatformEmailsService {
  private readonly logger = new Logger(PlatformEmailsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly mail: MailService,
  ) {}

  /** Once for each `about`, however often it is asked. */
  async queue(manager: EntityManager, email: PlatformEmail): Promise<void> {
    await manager.query(
      `INSERT INTO "platform_emails" ("about", "tenant_id", "to_address", "subject", "body")
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT ("about") DO NOTHING`,
      [
        email.about,
        email.tenantId,
        email.to,
        email.subject.slice(0, 200),
        writeLetter({ heading: email.subject, ...email.letter }).text,
      ],
    );
  }

  /** One pass. How many were sent. */
  async send(): Promise<number> {
    await this.dataSource.query(
      `UPDATE "platform_emails" SET "failed_at" = now(), "failure" = 'Too late to be of use'
        WHERE "sent_at" IS NULL AND "failed_at" IS NULL
          AND "created_at" < now() - interval '${TOO_LATE}'`,
    );
    if (!this.mail.available()) return 0;

    const until = Date.now() + PASS_MS;
    let sent = 0;
    for (;;) {
      const batch = await this.sendSome();
      sent += batch.sent;
      if (batch.tried < AT_ONCE || Date.now() >= until) return sent;
    }
  }

  private async sendSome(): Promise<{ tried: number; sent: number }> {
    // The try is counted as it is claimed, so one that hangs is not for ever.
    const [claimed] = await this.dataSource.query<
      [
        { id: string; to_address: string; subject: string; body: string; attempts: number }[],
        number,
      ]
    >(
      `UPDATE "platform_emails" SET "attempts" = "attempts" + 1,
              "next_attempt_at" = now() + interval '5 minutes' * 2 ^ "attempts"
        WHERE "id" IN (SELECT "id" FROM "platform_emails"
                        WHERE "sent_at" IS NULL AND "failed_at" IS NULL AND "next_attempt_at" <= now()
                        ORDER BY "created_at" LIMIT ${String(AT_ONCE)} FOR UPDATE SKIP LOCKED)
        RETURNING "id", "to_address", "subject", "body", "attempts"`,
    );
    let sent = 0;
    for (const email of claimed) {
      try {
        await this.mail.send({
          to: email.to_address,
          subject: email.subject,
          text: email.body,
          html: writeLetter(readLetter(email.subject, email.body)).html,
        });
        await this.dataSource.query(
          `UPDATE "platform_emails" SET "sent_at" = now(), "failure" = NULL WHERE "id" = $1`,
          [email.id],
        );
        sent += 1;
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        this.logger.warn(`An email was not sent (try ${String(email.attempts)}): ${why}`);
        await this.dataSource.query(
          `UPDATE "platform_emails" SET "failure" = $2,
                  "failed_at" = CASE WHEN "attempts" >= ${String(TRIES)} THEN now() END
            WHERE "id" = $1`,
          [email.id, why.slice(0, 500)],
        );
      }
    }
    return { tried: claimed.length, sent };
  }
}
