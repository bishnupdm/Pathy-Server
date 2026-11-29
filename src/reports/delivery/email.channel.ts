import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Transporter } from "nodemailer";

import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
import type { DeliveryChannel } from "../../database/entities/status.js";
import type { Deliverable, DeliveryChannelSender } from "./delivery-channel.js";

/**
 * Email, with the PDF attached (docs/PHASES.md Phase 12.3).
 *
 * ## Why this one attaches the document and WhatsApp does not
 *
 * The phase draws the distinction and gives the reason: a forwarded
 * *attachment* is an uncontrolled disclosure of a medical record, so
 * WhatsApp sends a link that expires and is logged. Email is different in
 * practice rather than in principle — a patient's mailbox is where they
 * expect their own records to arrive, and an attachment is what they can
 * keep without depending on a link still resolving. The phase says "the PDF
 * attached" for email and "never the document" for WhatsApp, and this is
 * that instruction followed rather than harmonised.
 *
 * ## The transport is built once, lazily
 *
 * A `Transporter` holds a connection pool. Building one per send would open
 * an SMTP connection per report; building one at boot would make an
 * unconfigured deployment fail to start over a channel it never uses.
 *
 * ## Retry is the queue's job, not this class's
 *
 * `nodemailer` has its own retry options and they are deliberately not used:
 * a retry the queue cannot see is a retry nobody can count, and the phase
 * wants a failed send visible. So this throws, and the worker decides
 * whether to try again and when.
 */
@Injectable()
export class EmailChannel implements DeliveryChannelSender {
  readonly channel: DeliveryChannel = "EMAIL";

  private readonly logger = new Logger(EmailChannel.name);
  private readonly config: AppEnvironment["delivery"]["smtp"];
  private transporter: Transporter | null = null;

  constructor(config: ConfigService) {
    this.config = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).delivery.smtp;
  }

  available(): boolean {
    return this.config.host !== "" && this.config.from !== "";
  }

  unavailableReason(): string {
    if (this.available()) return "";

    return "Email delivery is not configured for this deployment. Set SMTP_HOST and SMTP_FROM.";
  }

  async send(deliverable: Deliverable): Promise<void> {
    const transporter = await this.transport();

    await transporter.sendMail({
      from: this.config.from,
      to: deliverable.destination,
      subject: `${deliverable.laboratoryName} — report ${deliverable.reportNumber}`,
      // Plain text, not HTML. A clinical notification has nothing to gain
      // from markup, and a text part renders in every client there is.
      text: [
        `Dear ${deliverable.patientName},`,
        "",
        `Your laboratory report ${deliverable.reportNumber} is attached.`,
        "",
        "If you have questions about these results, please discuss them with",
        "the doctor who requested them.",
        "",
        deliverable.laboratoryName,
      ].join("\n"),
      attachments: [
        {
          filename: deliverable.filename,
          content: deliverable.pdf,
          contentType: "application/pdf",
        },
      ],
    });
  }

  /**
   * The shared transport.
   *
   * `nodemailer` is imported here rather than at the top of the file so a
   * deployment that never emails does not load it, and so the module graph
   * does not depend on it being installed to boot.
   */
  private async transport(): Promise<Transporter> {
    if (this.transporter !== null) return this.transporter;

    const nodemailer = await import("nodemailer");

    this.transporter = nodemailer.createTransport({
      host: this.config.host,
      port: this.config.port,
      secure: this.config.secure,
      // Omitted entirely when unset: an empty username makes nodemailer
      // attempt AUTH against a server that may not want it.
      ...(this.config.username === ""
        ? {}
        : { auth: { user: this.config.username, pass: this.config.password } }),
    });

    this.logger.log(`SMTP transport ready for ${this.config.host}:${String(this.config.port)}`);

    return this.transporter;
  }
}
