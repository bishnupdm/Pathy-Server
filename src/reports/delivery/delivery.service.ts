import { createHash, randomBytes } from "node:crypto";

import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource, In } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../../common/http/pagination.dto.js";
import type { Paginated } from "../../common/http/pagination.dto.js";
import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
import { DELIVERY_CHANNELS } from "../../database/entities/status.js";
import type { DeliveryChannel } from "../../database/entities/status.js";
import { PatientDeliveryConsent } from "../../patients/entities/patient-delivery-consent.entity.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Patient } from "../../patients/entities/patient.entity.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { ReportDelivery } from "../entities/report-delivery.entity.js";
import { Report } from "../entities/report.entity.js";
import { DELIVERY_CHANNELS_TOKEN } from "./delivery-channel.js";
import type { DeliveryChannelSender } from "./delivery-channel.js";
import { deliveryView } from "./delivery.view.js";
import type { ChannelOfferView, DeliveryView, WhatsAppMessageView } from "./delivery.view.js";
import { whatsappNumber } from "./whatsapp-number.js";
import type { CreateDeliveryDto, DeliveryQueryDto } from "../dto/delivery.dto.js";

/** Statuses a delivery may still be retried from. */
const RETRIABLE = ["FAILED"];

/**
 * Creating, listing and retrying deliveries
 * (docs/PHASES.md Phase 12.3, docs/API.md §21).
 *
 * The write side of the queue. `DeliveryWorkerService` is the read side, and
 * they share `report_deliveries` rather than a broker — see the note on the
 * entity for why.
 *
 * ## What may be delivered
 *
 * Only the **released** version of a report. An unreleased document has not
 * been authorised to leave the building, and an amended report's superseded
 * version is not what the laboratory now says — so a delivery always names
 * `reports.current_version_id` at the moment it is created, and that is
 * stored rather than followed.
 *
 * ## Counter is always offered; the others are earned
 *
 * A channel is offered when it is configured, the patient has a contact
 * detail for it, and they have consented. The phase's "a patient with no
 * verified contact detail gets the counter channel only" falls out of that
 * rather than being a special case — and `COUNTER` needs neither a detail
 * nor a recorded consent, because handing somebody their own report while
 * they stand at the desk is not a disclosure to authorise in advance.
 *
 * ## The token is minted by the worker, not here
 *
 * Only its digest is ever stored, exactly as a refresh token is — so the
 * plaintext has to be created in the same breath as the message that carries
 * it. Minting at creation time would mean either storing the plaintext for
 * the worker to find, which defeats hashing it, or minting a token nobody
 * can ever use. `DeliveryWorkerService` mints it, writes the digest, and
 * hands the plaintext straight to the channel.
 *
 * `whatsappMessage` is the one exception and keeps the same rule: there the
 * message itself is the answer, so the token is minted with it.
 */
@Injectable()
export class DeliveryService {
  private readonly config: AppEnvironment["delivery"];

  constructor(
    private readonly repositories: TenantRepositoryFactory,
    @Inject(DELIVERY_CHANNELS_TOKEN) private readonly senders: readonly DeliveryChannelSender[],
    config: ConfigService,
    private readonly dataSource: DataSource,
  ) {
    this.config = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).delivery;
  }

  /**
   * Which channels this report could go out on, and why not where not.
   *
   * Answered as a list with reasons rather than as a filtered set, because a
   * screen that simply omitted email leaves somebody wondering whether the
   * laboratory cannot email or this patient has not agreed to it — and those
   * have different fixes.
   */
  async channelsFor(context: TenantContext, reportId: string): Promise<ChannelOfferView[]> {
    const report = await this.report(context, reportId);
    const patient = await this.repositories.for(Patient, context).findByIdOrFail(report.patientId);

    const consents = await this.repositories
      .for(PatientDeliveryConsent, context)
      .find({ where: { patientId: patient.id } });

    return DELIVERY_CHANNELS.map((channel) => {
      const sender = this.sender(channel);
      const destination = this.destinationFor(channel, patient);
      const consent = consents.find((row) => row.channel === channel);

      const unavailable = !sender.available()
        ? sender.unavailableReason()
        : destination === null && channel !== "COUNTER"
          ? `This patient has no ${channel === "EMAIL" ? "email address" : "phone number"} on record.`
          : channel !== "COUNTER" && consent?.granted !== true
            ? `This patient has not consented to ${channel === "EMAIL" ? "email" : "WhatsApp"}.`
            : "";

      const offer: ChannelOfferView = {
        channel,
        available: unavailable === "",
        reason: unavailable === "" ? null : unavailable,
        destination,
      };
      if (channel !== "WHATSAPP") return offer;

      const reason = this.byHandReason(patient, consent?.granted === true);
      return {
        ...offer,
        byHand: {
          available: reason === null,
          reason,
          onPatient: reason !== null && this.config.publicBaseUrl !== "",
        },
      };
    });
  }

  /**
   * A WhatsApp message for somebody here to send from the laboratory's own
   * WhatsApp, on the web or in the app.
   *
   * It carries what the automatic one does, a link that expires and never the
   * document, and it asks the same consent. It is recorded as sent when it is
   * handed over, as a counter hand-over is: what happens in WhatsApp after that
   * is out of this system's sight.
   */
  async whatsappMessage(context: TenantContext, reportId: string): Promise<WhatsAppMessageView> {
    const { report, versionId } = await this.released(context, reportId);
    const offers = await this.channelsFor(context, reportId);
    const offer = offers.find((row) => row.channel === "WHATSAPP");
    const phone = whatsappNumber(offer?.destination ?? null);

    if (offer?.byHand?.available !== true || phone === null) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: offer?.byHand?.reason ?? "This report cannot be sent by WhatsApp.",
      });
    }

    const [patient, branch] = await Promise.all([
      this.repositories.for(Patient, context).findByIdOrFail(report.patientId),
      this.repositories.for(Branch, context).findByIdOrFail(report.branchId),
    ]);

    const token = mintToken();
    const now = new Date();
    const created = await this.repositories.for(ReportDelivery, context).save({
      branchId: report.branchId,
      reportId: report.id,
      reportVersionId: versionId,
      channel: "WHATSAPP" as const,
      destination: offer.destination,
      status: "SENT" as const,
      attempts: 1,
      nextAttemptAt: now,
      sentAt: now,
      tokenHash: digest(token),
      tokenExpiresAt: new Date(now.getTime() + this.config.linkTtlHours * 3_600_000),
      requestedBy: context.userId,
    });

    const name = [patient.firstName, patient.lastName].filter(Boolean).join(" ");
    return {
      delivery: deliveryView(created),
      phone,
      text: [
        `Dear ${name},`,
        `Your report ${report.reportNumber} from ${branch.legalName ?? branch.name} is ready.`,
        "",
        `${this.config.publicBaseUrl}/api/v1/r/${token}`,
        "",
        `This link works for ${period(this.config.linkTtlHours)}. Please do not share it.`,
      ].join("\n"),
    };
  }

  /**
   * Queue a delivery — or record a counter hand-over.
   *
   * A counter delivery is `SENT` the moment it is created: there is nothing
   * asynchronous about handing paper across a desk, and a row that sat
   * `PENDING` waiting for a worker to do nothing would be a queue entry that
   * never meant anything.
   */
  async create(
    context: TenantContext,
    reportId: string,
    dto: CreateDeliveryDto,
  ): Promise<DeliveryView> {
    const { report, versionId } = await this.released(context, reportId);

    const offers = await this.channelsFor(context, reportId);
    const offer = offers.find((row) => row.channel === dto.channel);

    if (offer === undefined || !offer.available) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: offer?.reason ?? "That is not a delivery channel this system knows.",
      });
    }

    const counter = dto.channel === "COUNTER";

    const created = await this.repositories.for(ReportDelivery, context).save({
      branchId: report.branchId,
      reportId: report.id,
      // The version as it stands now, stored rather than followed: a later
      // amendment must not retroactively change what was sent.
      reportVersionId: versionId,
      channel: dto.channel,
      destination: offer.destination,
      status: counter ? ("SENT" as const) : ("PENDING" as const),
      attempts: counter ? 1 : 0,
      nextAttemptAt: new Date(),
      sentAt: counter ? new Date() : null,
      // No token yet. The worker mints it with the message that carries it,
      // because only its digest is ever stored.
      tokenHash: null,
      tokenExpiresAt: null,
      requestedBy: context.userId,
    });

    return deliveryView(created);
  }

  /**
   * Put a failed delivery back on the queue.
   *
   * The other half of "a failed send must be visible and retryable rather
   * than silently lost": the row is the visibility, and this is the retry.
   * `attempts` is **not** reset — a delivery that has failed six times and
   * been retried twice should read that way.
   *
   * Any token from the failed attempt is dropped. The worker mints a fresh
   * one, so a link that may have been seen by whatever went wrong does not
   * come back.
   */
  async retry(context: TenantContext, deliveryId: string): Promise<DeliveryView> {
    const deliveries = this.repositories.for(ReportDelivery, context);
    const delivery = await this.load(context, deliveryId);

    if (!RETRIABLE.includes(delivery.status)) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          delivery.status === "SENT"
            ? "That delivery has already gone out."
            : `A delivery that is ${delivery.status.toLowerCase()} cannot be retried.`,
      });
    }

    await deliveries.update(
      { id: delivery.id, status: "FAILED" },
      {
        status: "PENDING" as const,
        nextAttemptAt: new Date(),
        tokenHash: null,
        tokenExpiresAt: null,
      },
    );

    return deliveryView(await this.load(context, deliveryId));
  }

  /** Every delivery attempted for one report, newest first. */
  async forReport(context: TenantContext, reportId: string): Promise<DeliveryView[]> {
    await this.report(context, reportId);

    const rows = await this.repositories
      .for(ReportDelivery, context)
      .find({ where: { reportId }, order: { createdAt: "DESC" } });

    return rows.map(deliveryView);
  }

  /**
   * A page of deliveries, for the screen that watches for failures.
   *
   * Defaults to nothing filtered, because a supervisor opening this screen
   * is usually looking for `FAILED` and the filter is theirs to set — but
   * the API understands it, so the row count always describes the rows.
   */
  async list(context: TenantContext, query: DeliveryQueryDto): Promise<Paginated<DeliveryView>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    if (context.authorizedBranchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const builder = this.repositories
      .for(ReportDelivery, context)
      .createQueryBuilder("delivery")
      .leftJoinAndSelect("delivery.report", "report")
      .andWhere("delivery.branchId IN (:...authorizedBranches)", {
        authorizedBranches: context.authorizedBranchIds,
      })
      .orderBy("delivery.createdAt", "DESC")
      .addOrderBy("delivery.id", "DESC")
      .skip(skip)
      .take(take);

    if (query.branchId) {
      builder.andWhere("delivery.branchId = :branchId", { branchId: query.branchId });
    }
    if (query.status && query.status !== "ALL") {
      builder.andWhere("delivery.status = :status", { status: query.status });
    }
    if (query.channel) {
      builder.andWhere("delivery.channel = :channel", { channel: query.channel });
    }
    if (query.search) {
      builder.andWhere(
        "(report.reportNumber ILIKE :search OR delivery.destination ILIKE :search)",
        { search: `%${query.search}%` },
      );
    }

    const [rows, total] = await builder.getManyAndCount();

    return { rows: rows.map(deliveryView), meta: paginatedMeta(page, pageSize, total) };
  }

  /**
   * Stop sending a superseded document.
   *
   * Called when a report is amended. A delivery that has already gone out
   * stays exactly as it is — it is a record of something that happened — but
   * one still sitting in the queue is now for a version the laboratory has
   * superseded, and sending it because it happened to be queued is worse
   * than not sending it at all.
   *
   * Runs inside the amendment's transaction, so a report is never amended
   * without its pending deliveries being stood down.
   *
   * The token digest is deliberately **left in place**. `CANCELLED` is
   * already enough to refuse the link — `ReportLinkService` checks the status
   * before anything else — and clearing the digest would make an attempt to
   * open a superseded link indistinguishable from a guessed token, which is
   * the one kind of access that is not logged. Keeping it means such an
   * attempt is recorded as `REVOKED`, which is what "every access is logged"
   * has to mean for the accesses worth reading.
   */
  async cancelPending(
    manager: EntityManager,
    context: TenantContext,
    reportId: string,
  ): Promise<void> {
    await this.repositories.inTransaction(ReportDelivery, context, manager).update(
      { reportId, status: In(["PENDING", "FAILED"]) },
      {
        status: "CANCELLED" as const,
        failureReason: "The report was amended before this delivery went out.",
      },
    );
  }

  // ------------------------------------------------------------- internals

  /**
   * The contact detail a channel would use.
   *
   * Read from the patient at creation time and then snapshotted onto the
   * delivery, so "which address did we actually use" survives somebody
   * correcting the record afterwards.
   */
  private destinationFor(channel: DeliveryChannel, patient: Patient): string | null {
    if (channel === "EMAIL") return patient.email;
    if (channel === "WHATSAPP") return patient.phone;
    return null;
  }

  /** Why nobody here can send it from the laboratory's own WhatsApp, or null. */
  private byHandReason(patient: Patient, consented: boolean): string | null {
    if (this.config.publicBaseUrl === "") {
      // Read at the front desk, so it names no setting. `docs/DEPLOYMENT.md` does.
      return "Patients have no web address to open their report at. Whoever set up this system can add it.";
    }
    if (patient.phone === null) return "This patient has no phone number on record.";
    if (whatsappNumber(patient.phone) === null) {
      return "This patient's phone number is not complete.";
    }
    return consented ? null : "This patient has not consented to WhatsApp.";
  }

  /** The report and the version that may leave the building, or a refusal. */
  private async released(
    context: TenantContext,
    reportId: string,
  ): Promise<{ report: Report; versionId: string }> {
    const report = await this.report(context, reportId);

    if (report.status !== "RELEASED" || report.currentVersionId === null) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          `Report ${report.reportNumber} has not been released, so it cannot be sent to the ` +
          "patient. Release it first.",
      });
    }

    return { report, versionId: report.currentVersionId };
  }

  private sender(channel: DeliveryChannel): DeliveryChannelSender {
    const sender = this.senders.find((candidate) => candidate.channel === channel);

    // Unreachable while `DELIVERY_CHANNELS` and the bound senders agree, and
    // a loud failure if somebody adds a value without an implementation.
    if (sender === undefined) {
      throw new Error(`No delivery channel is registered for ${channel}.`);
    }

    return sender;
  }

  private async report(context: TenantContext, reportId: string): Promise<Report> {
    const report = await this.repositories.for(Report, context).findByIdOrFail(reportId);
    this.repositories.assertBranchAuthorized(context, report.branchId);
    return report;
  }

  /** Another laboratory's delivery is a 404, never a 403. */
  private async load(context: TenantContext, deliveryId: string): Promise<ReportDelivery> {
    const delivery = await this.repositories
      .for(ReportDelivery, context)
      .findByIdOrFail(deliveryId, { relations: { report: true } });

    this.repositories.assertBranchAuthorized(context, delivery.branchId);

    return delivery;
  }
}

/**
 * A link token.
 *
 * 32 bytes from the system CSPRNG, base64url — the same strength a refresh
 * token gets, because this opens a medical record to whoever holds it.
 */
export function mintToken(): string {
  return randomBytes(32).toString("base64url");
}

/** How long a link stands, as a patient would say it. */
function period(hours: number): string {
  const [count, unit] = hours >= 48 ? [Math.floor(hours / 24), "day"] : [hours, "hour"];
  return `${String(count)} ${unit}${count === 1 ? "" : "s"}`;
}

/** The digest stored in place of a token. */
export function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
