import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";

import { HEAVY, RequestCost } from "../auth/decorators/request-cost.decorator.js";
import { RequiresFeature } from "../common/features/require-feature.decorator.js";
import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ReportLifecycleService } from "./report-lifecycle.service.js";
import { ReportsService } from "./reports.service.js";
import { AmendReportDto, ReportQueryDto } from "./dto/report.dto.js";

/**
 * Report rendering (docs/PHASES.md Phase 12.1, docs/API.md §20).
 *
 * Two routes over one order, and neither stores anything. Generation,
 * numbering, release and delivery are Phases 12.2 and 12.3 — this slice
 * proves the machinery those will use.
 *
 * `report:read` rather than `report:generate`: nothing here generates a
 * report in the sense the catalogue means. It reads what one would say.
 */
@Controller({ path: "orders", version: "1" })
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /**
   * The document model.
   *
   * The same data the PDF is rendered from, as JSON — so a screen can show
   * what a report will say without waiting for a browser to lay it out, and
   * so a failure in rendering can be told apart from a failure in
   * assembling.
   */
  @RequirePermissions("report:read")
  @RequiresFeature("reports")
  @Get(":id/report/preview")
  preview(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.reports.preview(tenant, id);
  }

  /**
   * The rendered PDF.
   *
   * Bypasses the `{ data }` envelope: it answers with bytes. `inline` so a
   * browser shows it rather than downloading it — this is a preview
   * somebody is checking, not a document they are filing.
   */
  //
  // The headers are set on the response rather than declared on the route,
  // so a refusal is not labelled `application/pdf`. Never cached: the
  // document changes as results are entered and verified, and a stale
  // preview is a verifier signing off what they saw an hour ago.
  @RequirePermissions("report:read")
  @RequiresFeature("reports")
  @RequestCost(HEAVY)
  @Get(":id/report/preview.pdf")
  async previewPdf(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Res() response: Response,
  ) {
    const pdf = await this.reports.previewPdf(tenant, id);

    response
      .status(HttpStatus.OK)
      .setHeader("Content-Type", "application/pdf")
      .setHeader("Content-Length", String(pdf.length))
      .setHeader("Cache-Control", "no-store")
      .setHeader("Content-Disposition", `inline; filename="report-preview.pdf"`)
      .send(pdf);
  }
}

/**
 * The report lifecycle (docs/PHASES.md Phase 12.2, docs/API.md §20).
 *
 * Three verbs and two reads, and the permission on each says which is
 * which: `report:generate` produces a document, `report:release` sends one
 * to the patient, and `report:read` looks. They are separate codes because
 * they are separate grants — the person who assembles a report and the
 * person who authorises it leaving the building are different roles
 * (docs/PRD.md §4).
 *
 * There is no `DELETE` and no `PATCH`. A released version is immutable and
 * an unreleased one is replaced by generating again; a correction is a new
 * version carrying a reason.
 */
@Controller({ path: "reports", version: "1" })
export class ReportLifecycleController {
  constructor(private readonly reports: ReportLifecycleService) {}

  @RequirePermissions("report:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: ReportQueryDto) {
    const { rows, meta } = await this.reports.list(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("report:read")
  @Get(":id")
  detail(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.reports.detail(tenant, id);
  }

  /**
   * Release the current version.
   *
   * 200 rather than 201: the version already exists, and this states that it
   * has gone to the patient rather than creating a resource.
   */
  @RequirePermissions("report:release")
  @RequiresFeature("reports")
  @Post(":id/release")
  @HttpCode(HttpStatus.OK)
  release(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.reports.release(tenant, id);
  }

  /** Supersede a released version with a new one carrying a reason. */
  @RequirePermissions("report:generate")
  @RequiresFeature("reports")
  @RequestCost(HEAVY)
  @Post(":id/amend")
  @HttpCode(HttpStatus.OK)
  amend(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AmendReportDto,
  ) {
    return this.reports.amend(tenant, id, dto);
  }

  /**
   * The stored PDF of one version — including every superseded one, which
   * is what "every prior version retrievable" means.
   *
   * Served from the file it was generated with, never re-rendered. That is
   * the completion criterion: a released report renders identically on every
   * later retrieval because it is not rendered again.
   */
  //
  // The headers are set on the response rather than declared on the route:
  // `@Header` applies to a refusal too, and an error envelope labelled
  // `application/pdf` is one no client will parse.
  @RequirePermissions("report:read")
  @Get(":id/versions/:versionId/pdf")
  async versionPdf(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("versionId", ParseUUIDPipe) versionId: string,
    @Res() response: Response,
  ) {
    const { bytes, report, version } = await this.reports.versionPdf(tenant, id, versionId);

    response
      .status(HttpStatus.OK)
      .setHeader("Content-Type", "application/pdf")
      .setHeader("Content-Length", String(bytes.length))
      .setHeader("Cache-Control", "no-store")
      .setHeader(
        "Content-Disposition",
        `inline; filename="${report.reportNumber}-v${String(version.versionNumber)}.pdf"`,
      )
      .send(bytes);
  }
}

/**
 * A report reached by its order (docs/API.md §20).
 *
 * Under `orders` because that is where somebody standing at a patient's
 * order asks the question, and it takes `report:read` for the same reason
 * `/orders/:id/samples` takes `sample:read`: the permission belongs to what
 * is being read, not to the path it is read through.
 */
@Controller({ path: "orders", version: "1" })
export class OrderReportController {
  constructor(private readonly reports: ReportLifecycleService) {}

  /** The report for this order, or null where none has been generated. */
  @RequirePermissions("report:read")
  @Get(":id/report")
  forOrder(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.reports.forOrder(tenant, id);
  }

  /**
   * Generate the report, or regenerate its unreleased version.
   *
   * 200 rather than 201 on purpose: regenerating is the common path, and a
   * route that answered 201 the first time and 200 afterwards would make a
   * caller branch on which it got.
   */
  @RequirePermissions("report:generate")
  @RequiresFeature("reports")
  @RequestCost(HEAVY)
  @Post(":id/report")
  @HttpCode(HttpStatus.OK)
  generate(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.reports.generate(tenant, id);
  }
}
