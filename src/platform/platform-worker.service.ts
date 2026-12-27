import { Injectable, Logger } from "@nestjs/common";
import type { OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";

import { AlertsService } from "../common/alerts/alerts.service.js";
import { ErrorListService } from "../common/alerts/error-list.service.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import { ChargesService } from "./billing/charges.service.js";
import { PlatformEmailsService } from "./billing/platform-emails.service.js";
import { RemindersService } from "./billing/reminders.service.js";
import { ClosingService } from "./leaving/closing.service.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * The platform's own work that nobody presses a button for.
 *
 * Email goes every minute and the rest every hour. Everything here can run
 * twice, or on two servers at once, and come to the same thing. **No
 * laboratory's plan depends on it**: where one stands is worked out from its
 * dates (`laboratory_billing`), so a server that was off changes nothing.
 */
@Injectable()
export class PlatformWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PlatformWorkerService.name);
  private readonly enabled: boolean;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private hourlyAt = 0;

  constructor(
    private readonly dataSource: DataSource,
    private readonly charges: ChargesService,
    private readonly reminders: RemindersService,
    private readonly emails: PlatformEmailsService,
    private readonly closing: ClosingService,
    private readonly errors: ErrorListService,
    private readonly alerts: AlertsService,
    config: ConfigService,
  ) {
    this.enabled = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).platform.workerEnabled;
  }

  onModuleInit(): void {
    if (!this.enabled) return;
    this.timer = setInterval(() => void this.tick(), MINUTE);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      if (Date.now() >= this.hourlyAt) {
        this.hourlyAt = Date.now() + HOUR;
        await this.runAll();
      } else {
        await this.job("Emails", () => this.emails.send());
      }
    } finally {
      this.running = false;
    }
  }

  /** Everything, once. Also what a scheduler outside asks for. */
  async runAll(): Promise<{ failed: string[] }> {
    const jobs: [string, () => Promise<unknown>][] = [
      // Before anything is made for a laboratory that has in fact paid.
      ["Payments", () => this.charges.checkLinks()],
      ["Unpaid upgrades", () => this.charges.dropUnpaidUpgrades()],
      ["Renewals", () => this.charges.raiseRenewals()],
      ["Reminders", () => this.reminders.queue()],
      ["Closing", () => this.closing.closeDue()],
      ["Emails", () => this.emails.send()],
      ["Old records", () => this.forget(jobs.map(([name]) => name))],
    ];
    const failed: string[] = [];
    for (const [name, run] of jobs) if (!(await this.job(name, run))) failed.push(name);
    return { failed };
  }

  private async forget(jobs: string[]): Promise<void> {
    // One that no longer exists would look late for ever (`/health`).
    await this.dataSource.query(`DELETE FROM "platform_jobs" WHERE "name" <> ALL($1)`, [jobs]);
    await this.dataSource.query(
      `DELETE FROM "server_errors" WHERE "last_at" < now() - interval '90 days'`,
    );
    // The names and addresses of people who never opened the link.
    await this.dataSource.query(
      `DELETE FROM "lab_signups"
        WHERE "invited_by" IS NULL AND "used_at" IS NULL
          AND "expires_at" < now() - interval '7 days'`,
    );
  }

  /** One failing does not stop the next. */
  private async job(name: string, run: () => Promise<unknown>): Promise<boolean> {
    try {
      await run();
      await this.dataSource.query(
        `INSERT INTO "platform_jobs" ("name", "last_ok_at") VALUES ($1, now())
         ON CONFLICT ("name") DO UPDATE SET "last_ok_at" = excluded."last_ok_at"`,
        [name],
      );
      return true;
    } catch (error) {
      this.logger.error(`${name} failed`, error instanceof Error ? error.stack : String(error));
      this.errors.record({ where: `Background: ${name}`, error });
      this.alerts.raise(`Background: ${name}`, [`The background job "${name}" failed.`]);
      return false;
    }
  }
}
