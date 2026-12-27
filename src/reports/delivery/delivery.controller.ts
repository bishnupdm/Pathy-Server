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
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";

import { Public } from "../../auth/decorators/public.decorator.js";
import { RequiresFeature } from "../../common/features/require-feature.decorator.js";
import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { DeliveryService } from "./delivery.service.js";
import { ReportLinkService } from "./report-link.service.js";
import { CreateDeliveryDto, DeliveryQueryDto } from "../dto/delivery.dto.js";

/**
 * Getting a released report to the patient
 * (docs/PHASES.md Phase 12.3, docs/API.md §21).
 *
 * `report:deliver` rather than `report:release`: releasing authorises a
 * document to leave the building, delivering hands it over, and the
 * receptionist at the counter is not the person who verified it. Reading the
 * history takes `report:read`, because it is a fact about the report.
 *
 * There is no `DELETE`. A delivery that went out is a record of something
 * that happened; one that failed is retried or left as the evidence.
 */
@Controller({ path: "reports", version: "1" })
export class ReportDeliveryController {
  constructor(
    private readonly deliveries: DeliveryService,
    private readonly links: ReportLinkService,
  ) {}

  /**
   * Which channels this report could go out on, with a reason for each that
   * it cannot.
   *
   * A list with reasons rather than a filtered set: a screen that simply
   * omitted email leaves somebody wondering whether the laboratory cannot
   * email or this patient has not agreed to it, and those have different
   * fixes.
   */
  @RequirePermissions("report:read")
  @Get(":id/delivery-channels")
  channels(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.deliveries.channelsFor(tenant, id);
  }

  @RequirePermissions("report:read")
  @Get(":id/deliveries")
  forReport(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.deliveries.forReport(tenant, id);
  }

  /**
   * Queue a delivery, or record a counter hand-over.
   *
   * 201: a delivery is a new record of an attempt, which is a resource this
   * creates — unlike release, which states something about one that exists.
   */
  @RequirePermissions("report:deliver")
  @RequiresFeature("reports")
  @Post(":id/deliveries")
  create(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateDeliveryDto,
  ) {
    return this.deliveries.create(tenant, id, dto);
  }

  /**
   * A message for somebody to send from the laboratory's own WhatsApp.
   *
   * 201 for the same reason as above: it records a delivery. It takes no body,
   * because who it goes to is the patient's record and nobody's choice.
   */
  @RequirePermissions("report:deliver")
  @RequiresFeature("reports")
  @Post(":id/whatsapp-message")
  whatsappMessage(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.deliveries.whatsappMessage(tenant, id);
  }
}

/**
 * Deliveries across reports — the screen that watches for failures
 * (docs/API.md §21).
 *
 * Its own resource rather than a filter on reports, because "what has failed
 * to reach a patient today" is a question about deliveries and does not start
 * from a report somebody already has in mind.
 */
@Controller({ path: "deliveries", version: "1" })
export class DeliveriesController {
  constructor(
    private readonly deliveries: DeliveryService,
    private readonly links: ReportLinkService,
  ) {}

  @RequirePermissions("report:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: DeliveryQueryDto) {
    const { rows, meta } = await this.deliveries.list(tenant, query);
    return withMeta(rows, meta);
  }

  /**
   * Put a failed delivery back on the queue.
   *
   * The other half of "a failed send must be visible and retryable rather
   * than silently lost": the list above is the visibility, this is the retry.
   */
  @RequirePermissions("report:deliver")
  @RequiresFeature("reports")
  @Post(":id/retry")
  @HttpCode(HttpStatus.OK)
  retry(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.deliveries.retry(tenant, id);
  }

  /**
   * Who has opened this delivery's link, and when.
   *
   * `report:read`, because it is a fact about a report reaching somebody. The
   * trail includes refused accesses: a run of them against one link is what a
   * leaked link looks like, and it is the reason to look at this at all.
   */
  @RequirePermissions("report:read")
  @Get(":id/accesses")
  accesses(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.links.accessesFor(tenant, id);
  }
}

/**
 * The link a patient follows (docs/API.md §21).
 *
 * Deliberately **not** `@RequiresFeature`. Every refusal here is 404 with one
 * message, so an anonymous caller cannot tell a real token from a guess; a
 * 402 would be a distinguishable fourth answer and would announce that this
 * deployment has reports at all. With the feature off no delivery exists, so
 * every token is unknown and the existing 404 is already the right one.
 *
 * The only `@Public()` route in this system outside sign-in, and the only one
 * that hands a medical record to somebody with no session. Everything that
 * bounds it is in `ReportLinkService`: the token is a digest in the database,
 * it expires, it is rate limited, and every access — refused ones included —
 * is written down.
 *
 * `/r/:token` is deliberately short. It goes into a WhatsApp message, where a
 * long URL is wrapped, truncated in previews, and harder for somebody to read
 * back over a telephone.
 *
 * The token is a **path parameter rather than a query string** because query
 * strings are the part of a URL most likely to end up in an access log, a
 * referrer header or a browser history sync.
 */
@Controller({ path: "r", version: "1" })
export class ReportLinkController {
  constructor(private readonly links: ReportLinkService) {}

  @Public()
  @Get(":token")
  async open(@Param("token") token: string, @Req() request: Request, @Res() response: Response) {
    const { bytes, filename } = await this.links.open(token, {
      // Unverified, and recorded as such: behind a proxy an address is
      // whatever the proxy says. It is for a human reading a trail.
      ip: request.ip ?? null,
      userAgent: request.get("user-agent") ?? null,
    });

    response
      .status(HttpStatus.OK)
      .setHeader("Content-Type", "application/pdf")
      .setHeader("Content-Length", String(bytes.length))
      // `no-store` and `noindex`: a medical record must not sit in a shared
      // cache, and must never be crawled if the link is ever posted.
      .setHeader("Cache-Control", "no-store, private")
      .setHeader("X-Robots-Tag", "noindex, nofollow")
      .setHeader("Content-Disposition", `inline; filename="${filename}"`)
      .send(bytes);
  }
}
