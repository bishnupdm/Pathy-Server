import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
import { MailService } from "../mail/mail.service.js";

/** One email per kind of failure in this long, however often it happens. */
const QUIET_MS = 15 * 60_000;

/**
 * Tells whoever runs the server that something broke
 * (docs/DEPLOYMENT.md, "Failure alerts").
 *
 * Says what failed and where to look, and never who it was about: an alert
 * leaves by email, so it carries no patient, no request body and no error
 * text, which can quote either.
 */
@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);
  private readonly to: string;
  private readonly quietUntil = new Map<string, number>();

  constructor(
    config: ConfigService,
    private readonly mail: MailService,
  ) {
    this.to = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).safety.alertEmail;
  }

  /** `kind` groups repeats; `lines` is what the email says. Never throws. */
  raise(kind: string, lines: readonly string[]): void {
    if (this.to === "" || !this.mail.available()) return;

    const now = Date.now();
    if ((this.quietUntil.get(kind) ?? 0) > now) return;
    this.quietUntil.set(kind, now + QUIET_MS);

    void this.mail
      .send({
        to: this.to,
        subject: `Lab server problem: ${kind}`,
        text: [
          ...lines,
          `Time: ${new Date(now).toISOString()}`,
          "",
          "Search the server log for the request id to see the full error.",
          "The same problem will not be emailed again for 15 minutes.",
        ].join("\n"),
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `An alert could not be emailed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
  }
}
