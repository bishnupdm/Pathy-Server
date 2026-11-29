import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
import type { LinkAccessOutcome } from "../../database/entities/status.js";
import { FilesService } from "../../files/files.service.js";
import { ReportDelivery } from "../entities/report-delivery.entity.js";
import { ReportLinkAccess } from "../entities/report-link-access.entity.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import { systemContext } from "../../tenant/types/tenant-context.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { digest } from "./delivery.service.js";
import type { LinkAccessView } from "./delivery.view.js";

/** The window the access count is measured over. */
const RATE_WINDOW_MS = 60 * 60 * 1000;

/** What a token resolved to, before any decision about serving it. */
interface Resolved {
  id: string;
  tenant_id: string;
  status: string;
  token_expires_at: Date;
  file_id: string;
  report_number: string;
  version_number: number;
}

/**
 * The link a patient follows (docs/PHASES.md Phase 12.3, docs/API.md §21).
 *
 * The only unauthenticated route in this system outside sign-in, and the
 * only one that hands a medical record to somebody with no session — so
 * everything here exists to bound that.
 *
 * ## Every access is logged, including the refused ones
 *
 * The phase asks for it in those words. A refusal is the access worth
 * logging most: a run of `RATE_LIMITED` or `EXPIRED` against one token is
 * what a leaked link looks like, and a log of successes alone would show
 * nothing.
 *
 * ## The rate limit counts the log
 *
 * Rather than a counter column beside it. One record of what happened cannot
 * disagree with itself. The limit is per token per hour, which lets a patient
 * open their report on a second device and stops a link posted in a group
 * chat from serving it indefinitely.
 *
 * ## Every refusal answers the same way
 *
 * An unknown token, an expired one and a cancelled one are all **404 with
 * one message**. Telling an anonymous caller which of those it was would let
 * them tell a real token from a guess, and a token is the only credential
 * this route has.
 *
 * ## No tenant context arrives with the request
 *
 * The token resolves to one. The lookup is the one read here that cannot go
 * through `TenantScopedRepository` — there is no tenant to scope it by yet —
 * so it is a single statement keyed on a unique digest, and everything after
 * it uses the tenant that statement returned.
 */
@Injectable()
export class ReportLinkService {
  private readonly logger = new Logger(ReportLinkService.name);
  private readonly config: AppEnvironment["delivery"];

  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly files: FilesService,
    config: ConfigService,
    private readonly dataSource: DataSource,
  ) {
    this.config = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).delivery;
  }

  /**
   * Open a report by its token.
   *
   * Returns the stored PDF — never a fresh render, for the same reason the
   * authenticated route does not: a released report renders identically on
   * every later retrieval because it is not rendered again.
   */
  async open(
    token: string,
    request: { ip: string | null; userAgent: string | null },
  ): Promise<{ bytes: Buffer; filename: string }> {
    const delivery = await this.resolve(token);

    // An unknown token gets the same answer as a dead one, and nothing is
    // logged — there is no delivery to log it against, and a row per
    // guessed token would be a log anybody could fill.
    if (delivery === null) throw this.refuse();

    const outcome = await this.assess(delivery);

    await this.log(delivery, outcome, request);

    if (outcome !== "SERVED") {
      this.logger.warn(`Report link refused (${outcome}) for delivery ${delivery.id}.`);
      throw this.refuse();
    }

    const context = this.contextFor(delivery);
    const { bytes } = await this.files.read(context, delivery.file_id);

    return {
      bytes,
      filename: `${delivery.report_number}-v${String(delivery.version_number)}.pdf`,
    };
  }

  /** The access trail for one delivery, newest first. */
  async accessesFor(context: TenantContext, deliveryId: string): Promise<LinkAccessView[]> {
    // The delivery is read first so another laboratory's id is a 404 rather
    // than an empty trail, which would read as "nobody has opened it".
    await this.repositories.for(ReportDelivery, context).assertOwns(deliveryId);

    const rows = await this.repositories.for(ReportLinkAccess, context).find({
      where: { reportDeliveryId: deliveryId },
      order: { accessedAt: "DESC" },
      take: 100,
    });

    return rows.map((row) => ({
      id: row.id,
      outcome: row.outcome,
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      accessedAt: row.accessedAt,
    }));
  }

  // ------------------------------------------------------------- internals

  /**
   * The delivery a token names, with what serving it needs.
   *
   * Keyed on the digest, never the token: the plaintext exists only in the
   * message the patient received. The join to `report_versions` is what
   * makes the file this token opens the file that version was released as —
   * so a link minted for version 1 cannot start serving version 2.
   */
  private async resolve(token: string): Promise<Resolved | null> {
    if (token.trim() === "") return null;

    const [row] = await this.dataSource.query<Resolved[]>(
      `
        SELECT d."id", d."tenant_id", d."status", d."token_expires_at",
               v."file_id", v."version_number", r."report_number"
          FROM "report_deliveries" d
          JOIN "report_versions" v
            ON v."id" = d."report_version_id" AND v."tenant_id" = d."tenant_id"
          JOIN "reports" r ON r."id" = d."report_id" AND r."tenant_id" = d."tenant_id"
         WHERE d."token_hash" = $1
      `,
      [digest(token)],
    );

    return row ?? null;
  }

  /** Whether this access may be served, and if not, why — for the log. */
  private async assess(delivery: Resolved): Promise<LinkAccessOutcome> {
    // A cancelled delivery's report was amended: what this link points at is
    // no longer what the laboratory says.
    if (delivery.status === "CANCELLED") return "REVOKED";
    if (delivery.token_expires_at.getTime() <= Date.now()) return "EXPIRED";

    const [counted] = await this.dataSource.query<{ count: string }[]>(
      `
        SELECT count(*) AS count
          FROM "report_link_accesses"
         WHERE "report_delivery_id" = $1
           AND "tenant_id" = $2
           AND "outcome" = 'SERVED'
           AND "accessed_at" > $3
      `,
      [delivery.id, delivery.tenant_id, new Date(Date.now() - RATE_WINDOW_MS)],
    );

    return Number(counted?.count ?? 0) >= this.config.linkMaxAccesses ? "RATE_LIMITED" : "SERVED";
  }

  /**
   * Write the access down.
   *
   * Through the scoped repository with the tenant the token resolved to,
   * because a log row is tenant-owned data like any other — the token is
   * what supplied the tenant, not what bypassed it.
   */
  private async log(
    delivery: Resolved,
    outcome: LinkAccessOutcome,
    request: { ip: string | null; userAgent: string | null },
  ): Promise<void> {
    await this.repositories.for(ReportLinkAccess, this.contextFor(delivery)).save({
      reportDeliveryId: delivery.id,
      outcome,
      ipAddress: request.ip,
      // Truncated to the column: a header is whatever a client chose to send.
      userAgent: request.userAgent === null ? null : request.userAgent.slice(0, 400),
    });
  }

  /**
   * The tenant context a resolved token supplies.
   *
   * No user and no permissions: whoever followed the link is not a user of
   * this system, and the token authorises exactly one thing — reading the
   * document it was minted for. Everything after this point is scoped by it.
   */
  private contextFor(delivery: Resolved): TenantContext {
    return systemContext(delivery.tenant_id);
  }

  /**
   * One refusal for every reason.
   *
   * Unknown, expired, revoked and rate-limited all answer identically.
   * Distinguishing them would let an anonymous caller tell a real token from
   * a guess, and the token is the only credential this route has.
   */
  private refuse(): NotFoundException {
    return new NotFoundException({
      code: ApiErrorCode.NOT_FOUND,
      message:
        "This report link is not available. It may have expired, or the report may have been " +
        "updated. Please contact the laboratory.",
    });
  }
}
