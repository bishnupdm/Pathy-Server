import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { SendMailOptions, Transporter } from "nodemailer";

import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";

/**
 * The one way this server sends an email.
 *
 * Lifted out of `EmailChannel` when password resets and failure alerts needed
 * the same connection. The transport holds a pool, so it is built once, and
 * lazily: a deployment that never emails neither loads `nodemailer` nor fails
 * to start over it. Nothing here retries — a caller that wants to does so
 * where the attempt can be counted.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly config: AppEnvironment["delivery"]["smtp"];
  private transporter: Transporter | null = null;

  constructor(config: ConfigService) {
    this.config = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).delivery.smtp;
  }

  available(): boolean {
    return this.config.host !== "" && this.config.from !== "";
  }

  async send(message: Omit<SendMailOptions, "from">): Promise<void> {
    const transporter = await this.transport();
    await transporter.sendMail({ ...message, from: this.config.from });
  }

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
