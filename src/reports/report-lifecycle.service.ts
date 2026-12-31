import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, In } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { FilesService } from "../files/files.service.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { Order } from "../orders/entities/order.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { DeliveryService } from "./delivery/delivery.service.js";
import { ReportVersion } from "./entities/report-version.entity.js";
import { Report } from "./entities/report.entity.js";
import { DocumentChromeService } from "../documents/document-chrome.service.js";
import type { ReportContent } from "./report-content.js";
import { ReportDocumentService } from "./report-document.service.js";
import { ReportPdfService } from "./report-pdf.service.js";
import { reportView } from "./report.view.js";
import type { ReportDetailView, ReportView } from "./report.view.js";
import type { AmendReportDto, ReportQueryDto } from "./dto/report.dto.js";

/** Statuses whose current version has not gone to the patient. */
const AWAITING_RELEASE = ["GENERATED", "AMENDED"];

/**
 * Whether any finding on this order is a critical value nobody has recorded
 * a telephone call about (docs/DATABASE.md §26.1).
 *
 * Pinned to `results.version`, so the question is "is the value that stands
 * **now** acknowledged" rather than "was something about this result once
 * acknowledged". An amendment that changes a critical value bumps that
 * version and so asks for the call to be made again — which is the whole
 * reason the acknowledgement is not a flag on the row.
 *
 * Only `results` can carry one: the critical bounds live on
 * `reference_ranges`, and a culture or a narrative has no numeric value to
 * compare against them.
 */
const UNACKNOWLEDGED_CRITICAL = `
  SELECT p."name" AS parameter
    FROM "results" r
    JOIN "order_items" oi
      ON oi."id" = r."order_item_id" AND oi."tenant_id" = r."tenant_id"
    JOIN "test_parameters" p
      ON p."id" = r."test_parameter_id" AND p."tenant_id" = r."tenant_id"
   WHERE r."tenant_id" = $1
     AND oi."order_id" = $2
     AND r."flag" IN ('CRITICAL_LOW', 'CRITICAL_HIGH')
     AND r."status" IN ('VERIFIED', 'RELEASED')
     AND NOT EXISTS (
       SELECT 1 FROM "critical_value_acknowledgements" a
        WHERE a."result_id" = r."id"
          AND a."tenant_id" = r."tenant_id"
          AND a."result_version" = r."version"
     )
`;

/** The signed results a report of this order would print. */
const SIGNED_RESULTS = `
    FROM "order_item_results" r
    JOIN "order_items" oi
      ON oi."id" = r."order_item_id" AND oi."tenant_id" = r."tenant_id"
   WHERE r."tenant_id" = $1
     AND oi."order_id" = $2
     AND oi."status" <> 'CANCELLED'
     AND r."status" IN ('VERIFIED', 'RELEASED')
`;

/**
 * The report lifecycle (docs/PHASES.md Phase 12.2, docs/DATABASE.md §27,
 * §28).
 *
 * Phase 12 is the third hard gate — "report versioning and release rules
 * must pass" (§33) — and these are those rules.
 *
 * ## Generate, release, amend
 *
 * **Generate** settles what has been *verified* as version 1. Regenerating
 * while that version is unreleased replaces what it says: an unreleased
 * version is a working document, nothing outside the laboratory refers to it,
 * and the same reasoning makes a result draft freely editable.
 *
 * **Release** makes the version again, so that nothing signed since is left
 * off it, stamps the version and the report, and moves the results it
 * printed to `RELEASED` — the status `RESULT_STATUSES` reserved for this
 * phase. It refuses while any critical value on the order is
 * unacknowledged, which is the promise Phase 11.2 made when it built
 * `critical_value_acknowledgements`.
 *
 * **Amend** is the only way past a released version, and it takes a reason.
 * It writes version N+1 from the results as they now stand and leaves version
 * N exactly as it was released. That is what makes "released reports are
 * immutable" a fact about the data rather than a rule somebody remembers.
 *
 * ## No PDF is made here
 *
 * A version keeps what it says and how it looks (`ReportContent`), and
 * `ReportPdfService` draws the PDF from that whenever one is wanted. A report
 * therefore reads the same on every later retrieval, whatever has changed
 * since, without a file being kept for it.
 */
@Injectable()
export class ReportLifecycleService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly documents: ReportDocumentService,
    private readonly pdfs: ReportPdfService,
    private readonly chrome: DocumentChromeService,
    private readonly files: FilesService,
    private readonly numbering: NumberingService,
    private readonly deliveries: DeliveryService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Generate the report for an order, or regenerate its unreleased version.
   *
   * What it says is read **before** the transaction opens, so that no row lock
   * is held while it is.
   */
  async generate(context: TenantContext, orderId: string): Promise<ReportDetailView> {
    const order = await this.order(context, orderId);
    const existing = await this.findForOrder(context, orderId);

    if (existing !== null && existing.status === "RELEASED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          `Report ${existing.reportNumber} has already been released and cannot be regenerated. ` +
          "Amend it instead, with a reason.",
      });
    }

    const version = existing?.currentVersionId ?? null;
    const nextNumber = existing === null ? 1 : (existing.currentVersion?.versionNumber ?? 1);

    // Known before the document is settled, so the first one carries it.
    const number = existing?.reportNumber ?? this.numbering.reportNumberFor(order.orderNumber);

    const content = await this.contentFor(context, orderId, {
      number,
      version: nextNumber,
      releasedAt: null,
    });

    const made = await this.dataSource.transaction(async (manager) => {
      const reports = this.repositories.inTransaction(Report, context, manager);
      const versions = this.repositories.inTransaction(ReportVersion, context, manager);

      const report =
        existing ??
        (await reports.save({
          branchId: order.branchId,
          patientId: order.patientId,
          orderId: order.id,
          // Per branch, like an order number (docs/DATABASE.md §27).
          reportNumber:
            number ??
            (await this.numbering.next(
              manager,
              NumberScope.REPORT,
              context.tenantId,
              order.branchId,
            )),
          status: "GENERATED" as const,
        }));

      const superseded =
        version === null ? null : await versions.findOne({ where: { id: version } });

      if (superseded === null) {
        const created = await versions.save({
          reportId: report.id,
          versionNumber: 1,
          content,
          generatedAt: new Date(),
          createdBy: context.userId,
          releaseReason: null,
        });

        await reports.update({ id: report.id }, { currentVersionId: created.id });
      } else {
        // The unreleased version is a working document. Making it again
        // keeps its number: nothing outside the laboratory has seen it.
        await this.settle(manager, context, superseded, { content, createdBy: context.userId });
      }

      return this.detail(context, report.id, manager);
    });

    await this.forgetPdf(context, existing?.currentVersion);
    return made;
  }

  /**
   * Release the current version to the patient, saying what the results say now.
   *
   * It is made again first, exactly as `generate` makes it. One made earlier
   * would go out without a test signed since, and `markResultsReleased` would
   * still call that test's results released.
   *
   * Refuses an unacknowledged critical value: Phase 11.2 built
   * `critical_value_acknowledgements` on the promise that a report carrying
   * one could not be released, and this is where that promise is kept.
   */
  async release(context: TenantContext, reportId: string): Promise<ReportDetailView> {
    const held = await this.load(context, reportId);
    this.assertReleasable(held);

    const { manager: outside } = this.dataSource;
    const signed = await this.signedOn(outside, context, held.orderId);
    const content = await this.contentFor(context, held.orderId, {
      number: held.reportNumber,
      version: held.currentVersion?.versionNumber ?? 1,
      releasedAt: null,
    });

    const released = await this.dataSource.transaction(async (manager) => {
      const report = await this.load(context, reportId, manager);
      const current = this.assertReleasable(report);

      await this.assertCriticalValuesAcknowledged(manager, context, report.orderId);

      const at = new Date();

      // Conditional on the status the caller was shown, so two people
      // releasing one report at once cannot both succeed.
      const { affected } = await this.repositories
        .inTransaction(Report, context, manager)
        .update(
          { id: report.id, status: In(AWAITING_RELEASE) },
          { status: "RELEASED" as const, releasedAt: at },
        );

      if (affected === 0) throw this.changedMeanwhile();

      await this.settle(manager, context, current, { content, generatedAt: at, releasedAt: at });
      await this.markResultsReleased(manager, context, report.orderId);

      // Asked after they are marked, so a result signed while the report was
      // being made is either on it or stops it.
      if ((await this.signedOn(manager, context, report.orderId)) !== signed) {
        throw this.changedMeanwhile();
      }

      return this.detail(context, report.id, manager);
    });

    await this.forgetPdf(context, held.currentVersion);
    return released;
  }

  /**
   * Amend a released report as a new version carrying a reason.
   *
   * The phase's critical rule, in one method: nothing about version N
   * changes, and version N+1 is made from what the results say now. It lands unreleased, so a corrected document
   * reaches the patient only when somebody releases it.
   */
  async amend(
    context: TenantContext,
    reportId: string,
    dto: AmendReportDto,
  ): Promise<ReportDetailView> {
    const report = await this.load(context, reportId);

    if (report.status !== "RELEASED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          "This report has not been released, so there is nothing to amend. " +
          "Generate it again to pick up corrected results.",
      });
    }

    const nextVersion = (report.currentVersion?.versionNumber ?? 1) + 1;

    const content = await this.contentFor(context, report.orderId, {
      number: report.reportNumber,
      version: nextVersion,
      releasedAt: null,
    });

    return this.dataSource.transaction(async (manager) => {
      const reports = this.repositories.inTransaction(Report, context, manager);
      const versions = this.repositories.inTransaction(ReportVersion, context, manager);

      const created = await versions.save({
        reportId: report.id,
        versionNumber: nextVersion,
        content,
        generatedAt: new Date(),
        createdBy: context.userId,
        releaseReason: dto.reason,
      });

      // `AMENDED`, not back to `GENERATED`: the patient still holds the
      // version that was released, and a report in that window has to be
      // visible as superseded rather than as never sent.
      const amended = await reports.update(
        { id: report.id, status: "RELEASED" },
        { status: "AMENDED" as const, releasedAt: null, currentVersionId: created.id },
      );

      if (amended.affected === 0) throw this.changedMeanwhile();

      // A delivery that has already gone out stays exactly as it is — the
      // patient holds that document and pretending otherwise would be a
      // second lie. One still sitting in the queue is for a version the
      // laboratory has just superseded, though, and sending it because it
      // happened to be queued is worse than not sending it at all. Inside
      // the amendment's transaction, so a report is never amended without
      // its pending deliveries being stood down.
      await this.deliveries.cancelPending(manager, context, report.id);

      return this.detail(context, report.id, manager);
    });
  }

  // ------------------------------------------------------------------ reads

  /** A page of reports, never wider than the caller's branch access. */
  async list(context: TenantContext, query: ReportQueryDto): Promise<Paginated<ReportView>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    if (context.authorizedBranchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const builder = this.repositories
      .for(Report, context)
      .createQueryBuilder("report")
      .leftJoinAndSelect("report.patient", "patient")
      .leftJoinAndSelect("report.currentVersion", "currentVersion")
      .leftJoinAndSelect("report.order", "order")
      .andWhere("report.branchId IN (:...authorizedBranches)", {
        authorizedBranches: context.authorizedBranchIds,
      })
      .orderBy("report.createdAt", "DESC")
      .addOrderBy("report.reportNumber", "DESC")
      .skip(skip)
      .take(take);

    // Asking for a branch outside the grant narrows to nothing rather than
    // widening: the predicate above still stands.
    if (query.branchId) {
      builder.andWhere("report.branchId = :branchId", { branchId: query.branchId });
    }
    if (query.patientId) {
      builder.andWhere("report.patientId = :patientId", { patientId: query.patientId });
    }
    if (query.status === "AWAITING_RELEASE") {
      builder.andWhere("report.status IN (:...awaiting)", { awaiting: AWAITING_RELEASE });
    } else if (query.status && query.status !== "ALL") {
      builder.andWhere("report.status = :status", { status: query.status });
    }
    if (query.search) {
      builder.andWhere(
        "(report.reportNumber ILIKE :search" +
          " OR patient.patientCode ILIKE :search" +
          " OR patient.firstName ILIKE :search" +
          " OR patient.lastName ILIKE :search)",
        { search: `%${query.search}%` },
      );
    }

    const [rows, total] = await builder.getManyAndCount();

    return { rows: rows.map(reportView), meta: paginatedMeta(page, pageSize, total) };
  }

  /** One report with every version it has had, newest first. */
  async detail(
    context: TenantContext,
    reportId: string,
    manager?: EntityManager,
  ): Promise<ReportDetailView> {
    const report = await this.load(context, reportId, manager);

    const versions = await (
      manager
        ? this.repositories.inTransaction(ReportVersion, context, manager)
        : this.repositories.for(ReportVersion, context)
    ).find({ where: { reportId }, order: { versionNumber: "DESC" } });

    return {
      report: reportView(report),
      versions,
      outOfDate:
        report.status !== "RELEASED" &&
        report.currentVersionId !== null &&
        (await this.signedSince(
          manager ?? this.dataSource.manager,
          context,
          report.orderId,
          report.currentVersionId,
        )),
    };
  }

  /** The report for an order, or null where none has been generated. */
  async forOrder(context: TenantContext, orderId: string): Promise<ReportDetailView | null> {
    await this.order(context, orderId);
    const report = await this.findForOrder(context, orderId);

    return report === null ? null : this.detail(context, report.id);
  }

  /**
   * The PDF of one version, and never of any other: what it says is what the
   * patient was sent.
   */
  async versionPdf(
    context: TenantContext,
    reportId: string,
    versionId: string,
  ): Promise<{ bytes: Buffer; report: Report; version: ReportVersion }> {
    const report = await this.load(context, reportId);
    const version = await this.repositories.for(ReportVersion, context).findByIdOrFail(versionId);

    if (version.reportId !== report.id) {
      // A version reached through the wrong report's route names something
      // that does not exist at that path.
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "That version belongs to a different report.",
      });
    }

    return { bytes: await this.pdfs.ofVersion(context, version.id), report, version };
  }

  // ------------------------------------------------------------- internals

  /**
   * What a report says and how it looks, at this moment.
   *
   * `verifiedOnly` — the phase's first rule. A report says what the
   * laboratory has signed off, and nothing else.
   */
  private async contentFor(
    context: TenantContext,
    orderId: string,
    identity: { number: string | null; version: number; releasedAt: Date | null },
  ): Promise<ReportContent> {
    const document = await this.documents.assemble(context, orderId, {
      // No watermark: this *is* the report. Phase 12.1's preview is the one
      // that has to say it is not.
      watermark: null,
      verifiedOnly: true,
      report:
        identity.number === null
          ? null
          : { number: identity.number, version: identity.version, releasedAt: identity.releasedAt },
    });

    if (document.sections.length === 0) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message:
          "Nothing on this order has been verified yet, so there is nothing to report. " +
          "A report carries verified results only.",
      });
    }

    // The design in force now, whole, for the record of what it was made in. The PDF
    // is drawn in the design of the day it is asked for (`ReportPdfService`).
    const order = await this.order(context, orderId);
    const chrome = await this.chrome.snapshotFor(context, order.branchId, "REPORT");

    return { document, chrome };
  }

  private async order(context: TenantContext, orderId: string): Promise<Order> {
    const order = await this.repositories.for(Order, context).findByIdOrFail(orderId);
    this.repositories.assertBranchAuthorized(context, order.branchId);

    if (order.status === "CANCELLED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "This order has been cancelled, so its results are not to be reported.",
      });
    }

    return order;
  }

  private async findForOrder(context: TenantContext, orderId: string): Promise<Report | null> {
    return this.repositories
      .for(Report, context)
      .findOne({ where: { orderId }, relations: { currentVersion: true } });
  }

  /** Its unreleased version, or why there is none to release. */
  private assertReleasable(report: Report): ReportVersion {
    if (report.status === "RELEASED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: `Report ${report.reportNumber} has already been released.`,
      });
    }

    if (!report.currentVersion) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "This report has no generated version to release.",
      });
    }

    return report.currentVersion;
  }

  private changedMeanwhile(): ConflictException {
    return new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        "This report has been changed by someone else since you loaded it. " +
        "Reload and try again.",
    });
  }

  /** Writes what an unreleased version says, in place of what it said. */
  private async settle(
    manager: EntityManager,
    context: TenantContext,
    version: ReportVersion,
    change: Partial<Pick<ReportVersion, "content" | "createdBy" | "generatedAt" | "releasedAt">>,
  ): Promise<void> {
    await this.repositories
      .inTransaction(ReportVersion, context, manager)
      .update({ id: version.id }, { generatedAt: new Date(), ...change, fileId: null });
  }

  /**
   * Removes the PDF of a version made before versions held their content, now
   * that `settle` has replaced it.
   *
   * Once that is saved, and never inside it: the store has a connection of its
   * own, and where there is only one the two would wait for each other for ever.
   */
  private async forgetPdf(
    context: TenantContext,
    version: ReportVersion | null | undefined,
  ): Promise<void> {
    if (version?.fileId) await this.files.remove(context, version.fileId);
  }

  /** Which signatures an order's report rests on. It differs once any of them does. */
  private async signedOn(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<string> {
    const [row] = await manager.query<{ signed: string }[]>(
      `SELECT concat_ws(' ', count(*), max(r."verified_at")) AS signed ${SIGNED_RESULTS}`,
      [context.tenantId, orderId],
    );
    return row?.signed ?? "";
  }

  /** Whether a result has been signed since this version was made. */
  private async signedSince(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
    versionId: string,
  ): Promise<boolean> {
    const rows = await manager.query<unknown[]>(
      `
        SELECT 1 ${SIGNED_RESULTS}
           AND r."verified_at" > (
             SELECT v."generated_at" FROM "report_versions" v
              WHERE v."tenant_id" = $1 AND v."id" = $3
           )
         LIMIT 1
      `,
      [context.tenantId, orderId, versionId],
    );
    return rows.length > 0;
  }

  /** Another laboratory's report is a 404, never a 403. */
  private async load(
    context: TenantContext,
    reportId: string,
    manager?: EntityManager,
  ): Promise<Report> {
    const report = await (
      manager
        ? this.repositories.inTransaction(Report, context, manager)
        : this.repositories.for(Report, context)
    ).findByIdOrFail(reportId, { relations: { patient: true, currentVersion: true } });

    this.repositories.assertBranchAuthorized(context, report.branchId);

    return report;
  }

  /**
   * Refuse to release while a panic value has not been telephoned through.
   *
   * Named parameters rather than a count, because "which one" is the only
   * useful thing to tell somebody who now has a call to make.
   */
  private async assertCriticalValuesAcknowledged(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<void> {
    const rows = await manager.query<{ parameter: string }[]>(UNACKNOWLEDGED_CRITICAL, [
      context.tenantId,
      orderId,
    ]);

    if (rows.length === 0) return;

    const names = [...new Set(rows.map((row) => row.parameter))].join(", ");

    throw new ConflictException({
      code: ApiErrorCode.CONFLICT,
      message:
        `${names} ${rows.length === 1 ? "is a critical value" : "are critical values"} with no ` +
        "clinician recorded as told. Record the call before releasing this report.",
    });
  }

  /**
   * Move the findings this report printed to `RELEASED`.
   *
   * The status `RESULT_STATUSES` reserved for this phase, and the last edge
   * of the result lifecycle to be reached. Only verified rows move: an
   * unverified one was not on the document.
   *
   * Written across all three discipline tables rather than through the
   * `order_item_results` view, because a view over a UNION is not
   * updatable — the one thing that question cannot be asked of it.
   */
  private async markResultsReleased(
    manager: EntityManager,
    context: TenantContext,
    orderId: string,
  ): Promise<void> {
    for (const table of ["results", "micro_results", "narrative_results"]) {
      await manager.query(
        `
          UPDATE "${table}" AS r
             SET "status" = 'RELEASED', "updated_at" = now()
           WHERE r."tenant_id" = $1
             AND r."status" = 'VERIFIED'
             AND EXISTS (
               SELECT 1 FROM "order_items" oi
                WHERE oi."id" = r."order_item_id"
                  AND oi."tenant_id" = r."tenant_id"
                  AND oi."order_id" = $2
             )
        `,
        [context.tenantId, orderId],
      );
    }
  }
}
