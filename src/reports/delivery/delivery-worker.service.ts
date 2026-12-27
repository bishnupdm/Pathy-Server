import { Inject, Injectable, Logger } from "@nestjs/common";
import type { OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";

import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
import type { DeliveryChannel } from "../../database/entities/status.js";
import { ErrorListService } from "../../common/alerts/error-list.service.js";
import { FeaturesService } from "../../common/features/features.service.js";
import { FilesService } from "../../files/files.service.js";
import { systemContext } from "../../tenant/types/tenant-context.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { DELIVERY_CHANNELS_TOKEN } from "./delivery-channel.js";
import type { DeliveryChannelSender } from "./delivery-channel.js";
import { digest, mintToken } from "./delivery.service.js";

/** How many due deliveries one pass takes. */
const BATCH_SIZE = 10;

/**
 * Claim due deliveries, exclusively, without blocking each other.
 *
 * `FOR UPDATE SKIP LOCKED` is what makes this a queue: two workers running
 * the same statement take disjoint rows instead of one waiting on the other.
 * The status moves to `SENDING` in the same statement, so a crash mid-send
 * leaves a row that says so rather than a job that silently reappears.
 *
 * `attempts` is incremented **on claim**, not on success. A send that hangs
 * and is never heard from again has still been attempted, and a counter that
 * only advanced on completion would let such a delivery be retried for ever.
 *
 * A suspended laboratory's rows stay `PENDING` and go out if it is reopened.
 *
 * The update is wrapped in a CTE and selected back out because `query()`
 * decides its return shape from the statement's leading command: an `UPDATE`
 * — even one with `RETURNING` — comes back as an affected count beside the
 * rows rather than as the rows. Ending on a `SELECT` is what makes this
 * return claimed deliveries. The same phrasing, for the same reason, is in
 * `ResultLifecycleService`.
 */
const CLAIM = `
  WITH due AS (
    SELECT q."id"
      FROM "report_deliveries" q
      JOIN "tenants" t ON t."id" = q."tenant_id"
                      AND t."status" = 'ACTIVE' AND t."reports_included"
     WHERE q."status" = 'PENDING'
       AND q."next_attempt_at" <= now()
     ORDER BY q."next_attempt_at"
     LIMIT $1
       FOR UPDATE OF q SKIP LOCKED
  ), claimed AS (
    UPDATE "report_deliveries" d
       SET "status" = 'SENDING',
           "attempts" = d."attempts" + 1,
           "updated_at" = now()
      FROM due
     WHERE d."id" = due."id"
    RETURNING d."id", d."tenant_id", d."branch_id", d."report_id", d."report_version_id",
              d."channel", d."destination", d."attempts"
  )
  SELECT "id", "tenant_id", "branch_id", "report_id", "report_version_id",
         "channel", "destination", "attempts"
    FROM claimed
`;

/** One claimed row, as PostgreSQL returns it. */
interface Claimed {
  id: string;
  tenant_id: string;
  branch_id: string;
  report_id: string;
  report_version_id: string;
  channel: DeliveryChannel;
  destination: string | null;
  attempts: number;
}

/** What the claimed delivery needs from elsewhere to be sendable. */
interface Assembled {
  patientName: string;
  reportNumber: string;
  laboratoryName: string;
  fileId: string;
  versionNumber: number;
}

/**
 * The delivery worker (docs/PHASES.md Phase 12.3).
 *
 * The first work in this system that is not request-scoped. It polls
 * `report_deliveries` — the table *is* the queue — and the phase's three
 * requirements map onto three properties of this class:
 *
 * - **It needs a queue.** `FOR UPDATE SKIP LOCKED` gives one, over
 *   PostgreSQL, with no broker and no second datastore to keep in step with
 *   the record of what was sent.
 * - **A failed send must be visible and retryable.** A failure writes
 *   `failure_reason` and either schedules a retry or leaves the row
 *   `FAILED`. Nothing is swallowed, and nothing disappears.
 * - **Jobs are tenant-aware** (`docs/ARCHITECTURE.md` §29). A claimed row
 *   carries its tenant and branch, and everything the worker then reads goes
 *   through `TenantScopedRepository` with a context built from that row — so
 *   a job cannot reach another laboratory's report even though it runs with
 *   no session.
 *
 * ## Why polling rather than `LISTEN`/`NOTIFY`
 *
 * A notification is lost if no worker is connected when it fires, so a
 * `NOTIFY`-driven queue still needs a poll to catch up — which means
 * building the poll anyway and then adding a second mechanism that only
 * reduces latency. A report is not latency-critical to the second, and one
 * mechanism that always works beats two where one sometimes does.
 *
 * ## Why it can be switched off
 *
 * `DELIVERY_WORKER_ENABLED` is false under test, where a background poller
 * would claim the rows a suite is asserting about, and it is the switch a
 * deployment uses to run the API and the worker as separate processes.
 */
@Injectable()
export class DeliveryWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeliveryWorkerService.name);
  private readonly config: AppEnvironment["delivery"];
  private timer: NodeJS.Timeout | null = null;
  /** Guards against a slow pass overlapping the next tick. */
  private running = false;

  constructor(
    @Inject(DELIVERY_CHANNELS_TOKEN) private readonly senders: readonly DeliveryChannelSender[],
    private readonly files: FilesService,
    config: ConfigService,
    private readonly dataSource: DataSource,
    private readonly features: FeaturesService,
    private readonly errors: ErrorListService,
  ) {
    this.config = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).delivery;
  }

  onModuleInit(): void {
    // A deployment without reports has nothing to deliver: no report can be
    // released, so no delivery can be created. Deriving this rather than
    // leaving it to `DELIVERY_WORKER_ENABLED` means a host that switched
    // reports off cannot also be left polling an always-empty queue every
    // five seconds because somebody set one variable and not the other.
    if (!this.features.isEnabled("reports")) {
      this.logger.log("Delivery worker not started: the reports feature is disabled.");
      return;
    }

    if (!this.config.workerEnabled) {
      this.logger.log("Delivery worker disabled by configuration.");
      return;
    }

    // `unref` so the timer never holds the process open: a shutdown should
    // not wait out a poll interval.
    this.timer = setInterval(() => void this.drain(), this.config.pollIntervalMs);
    this.timer.unref();

    this.logger.log(
      `Delivery worker polling every ${String(this.config.pollIntervalMs)}ms, ` +
        `up to ${String(this.config.maxAttempts)} attempts.`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * One pass: claim what is due and send it.
   *
   * Public because the tests drive it directly rather than waiting for a
   * timer — a suite that slept for a poll interval would be slow and flaky,
   * and this is the same code path the interval calls.
   */
  async drain(): Promise<number> {
    if (this.running) return 0;
    this.running = true;

    try {
      const claimed = await this.dataSource.query<Claimed[]>(CLAIM, [BATCH_SIZE]);

      for (const delivery of claimed) {
        await this.attempt(delivery);
      }

      return claimed.length;
    } catch (error) {
      // A pass must never throw out of the interval: an unhandled rejection
      // in a timer takes the process down, and a delivery failing is not a
      // reason to stop delivering.
      this.logger.error(
        `Delivery pass failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.errors.record({ where: "Sending reports", error });
      return 0;
    } finally {
      this.running = false;
    }
  }

  /** Send one claimed delivery, and record what happened either way. */
  private async attempt(delivery: Claimed): Promise<void> {
    // A context built from the claimed row, not from a request — which is
    // what makes the job tenant-aware in the sense §29 means.
    const context = systemContext(delivery.tenant_id, [delivery.branch_id]);

    try {
      const assembled = await this.assemble(context, delivery);
      const sender = this.sender(delivery.channel);

      if (!sender.available()) throw new Error(sender.unavailableReason());
      if (delivery.destination === null) {
        throw new Error("This delivery has no destination to send to.");
      }

      // Minted here, with the message that carries it: only the digest is
      // ever stored, so the plaintext cannot be created any earlier.
      const token = delivery.channel === "WHATSAPP" ? mintToken() : null;

      if (token !== null) {
        if (this.config.publicBaseUrl === "") {
          throw new Error(
            "A report link cannot be built because PUBLIC_BASE_URL is not configured.",
          );
        }

        await this.dataSource.query(
          `UPDATE "report_deliveries"
              SET "token_hash" = $2, "token_expires_at" = $3, "updated_at" = now()
            WHERE "id" = $1 AND "tenant_id" = $4`,
          [
            delivery.id,
            digest(token),
            new Date(Date.now() + this.config.linkTtlHours * 3_600_000),
            delivery.tenant_id,
          ],
        );
      }

      const { bytes } = await this.files.read(context, assembled.fileId);

      await sender.send({
        destination: delivery.destination,
        patientName: assembled.patientName,
        reportNumber: assembled.reportNumber,
        laboratoryName: assembled.laboratoryName,
        pdf: bytes,
        filename: `${assembled.reportNumber}-v${String(assembled.versionNumber)}.pdf`,
        link: token === null ? null : `${this.config.publicBaseUrl}/api/v1/r/${token}`,
      });

      await this.dataSource.query(
        `UPDATE "report_deliveries"
            SET "status" = 'SENT', "sent_at" = now(), "failure_reason" = NULL,
                "updated_at" = now()
          WHERE "id" = $1 AND "tenant_id" = $2`,
        [delivery.id, delivery.tenant_id],
      );

      this.logger.log(`Delivered report ${assembled.reportNumber} by ${delivery.channel}.`);
    } catch (error) {
      await this.recordFailure(delivery, error);
    }
  }

  /**
   * Write the failure down, and decide whether to try again.
   *
   * Exhausted attempts leave the row `FAILED` rather than retrying for ever:
   * past a handful of tries the problem is a wrong address or a provider
   * that has said no, and a human has to look. `failure_reason` is what they
   * read, so it carries the channel's own words.
   *
   * The backoff doubles per attempt, which spreads a provider outage out
   * instead of hammering it.
   */
  private async recordFailure(delivery: Claimed, error: unknown): Promise<void> {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
    const exhausted = delivery.attempts >= this.config.maxAttempts;
    const backoff = this.config.retryBackoffMs * 2 ** (delivery.attempts - 1);

    await this.dataSource.query(
      `UPDATE "report_deliveries"
          SET "status" = $3,
              "failure_reason" = $4,
              "next_attempt_at" = $5,
              "updated_at" = now()
        WHERE "id" = $1 AND "tenant_id" = $2`,
      [
        delivery.id,
        delivery.tenant_id,
        exhausted ? "FAILED" : "PENDING",
        reason,
        new Date(Date.now() + (exhausted ? 0 : backoff)),
      ],
    );

    this.logger[exhausted ? "error" : "warn"](
      `Delivery ${delivery.id} attempt ${String(delivery.attempts)} failed: ${reason}` +
        (exhausted ? " — giving up, left for a human to retry." : ""),
    );
  }

  /**
   * What the message needs, read with the claimed row's own tenant context.
   *
   * One statement rather than four repository reads: a worker pass should be
   * cheap, and every one of these is on the primary key of its table. The
   * tenant is named explicitly, which is the same discipline every other raw
   * statement in this system keeps.
   */
  private async assemble(context: TenantContext, delivery: Claimed): Promise<Assembled> {
    const [row] = await this.dataSource.query<
      {
        first_name: string;
        last_name: string | null;
        report_number: string;
        legal_name: string | null;
        branch_name: string;
        file_id: string;
        version_number: number;
      }[]
    >(
      `
        SELECT p."first_name", p."last_name", r."report_number",
               b."legal_name", b."name" AS branch_name,
               v."file_id", v."version_number"
          FROM "reports" r
          JOIN "patients" p ON p."id" = r."patient_id" AND p."tenant_id" = r."tenant_id"
          JOIN "branches" b ON b."id" = r."branch_id" AND b."tenant_id" = r."tenant_id"
          JOIN "report_versions" v
            ON v."id" = $3 AND v."tenant_id" = r."tenant_id" AND v."report_id" = r."id"
         WHERE r."tenant_id" = $1 AND r."id" = $2
      `,
      [context.tenantId, delivery.report_id, delivery.report_version_id],
    );

    if (!row) {
      // The version this delivery names is gone or does not belong to the
      // report. Nothing to send, and retrying will not change that.
      throw new Error("The report version this delivery names could not be found.");
    }

    return {
      patientName: [row.first_name, row.last_name].filter(Boolean).join(" "),
      reportNumber: row.report_number,
      laboratoryName: row.legal_name ?? row.branch_name,
      fileId: row.file_id,
      versionNumber: row.version_number,
    };
  }

  private sender(channel: DeliveryChannel): DeliveryChannelSender {
    const sender = this.senders.find((candidate) => candidate.channel === channel);

    if (sender === undefined) {
      throw new Error(`No delivery channel is registered for ${channel}.`);
    }

    return sender;
  }
}
