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
} from "@nestjs/common";

import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { SamplesService } from "./samples.service.js";
import {
  CollectSampleDto,
  ReceiveSampleDto,
  RejectSampleDto,
  SampleQueryDto,
} from "./dto/sample.dto.js";

/**
 * Samples (docs/PHASES.md §16, docs/DATABASE.md §23, §24).
 *
 * There is no create route. Samples are planned from the order that needs
 * them — see `SamplesService.planForOrder` — so the only things a person
 * does to a sample are the three lifecycle steps, and each has its own
 * permission code in the catalogue: `sample:collect`, `sample:receive`,
 * `sample:reject`. They are separate grants because they are separate jobs:
 * a phlebotomist draws, a reception desk accepts, and refusing a specimen is
 * a decision with a cost to the patient.
 *
 * Samples are branch-owned as well as tenant-owned, so these routes enforce
 * both axes: the tenant through `TenantScopedRepository`, the branch through
 * the caller's `authorizedBranchIds` (docs/MULTI_TENANCY.md §11, §12).
 *
 * Nothing here deletes. A sample that should not have been drawn is
 * rejected, which is a record of what happened rather than an absence of one
 * (docs/DATABASE.md §43).
 *
 * The three lifecycle routes answer **200, not 201**: they move a sample
 * that already exists rather than creating one, the same convention invoice
 * cancellation and payment voiding follow.
 */
@Controller({ path: "samples", version: "1" })
export class SamplesController {
  constructor(private readonly samples: SamplesService) {}

  @RequirePermissions("sample:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: SampleQueryDto) {
    const { rows, meta } = await this.samples.list(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("sample:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.samples.findOne(tenant, id);
  }

  @RequirePermissions("sample:read")
  @Get(":id/events")
  listEvents(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.samples.listEvents(tenant, id);
  }

  @RequirePermissions("sample:collect")
  @Post(":id/collect")
  @HttpCode(HttpStatus.OK)
  collect(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CollectSampleDto,
  ) {
    return this.samples.collect(tenant, id, dto);
  }

  @RequirePermissions("sample:receive")
  @Post(":id/receive")
  @HttpCode(HttpStatus.OK)
  receive(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ReceiveSampleDto,
  ) {
    return this.samples.receive(tenant, id, dto);
  }

  @RequirePermissions("sample:reject")
  @Post(":id/reject")
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: RejectSampleDto,
  ) {
    return this.samples.reject(tenant, id, dto);
  }
}

/**
 * The samples drawn for one order.
 *
 * A second controller rather than a route on `OrdersController`, because the
 * permission is the sample's (`sample:read`) and not the order's. Mounting
 * it here keeps `OrdersController` from advertising a grant it does not use.
 */
@Controller({ path: "orders", version: "1" })
export class OrderSamplesController {
  constructor(private readonly samples: SamplesService) {}

  @RequirePermissions("sample:read")
  @Get(":id/samples")
  listForOrder(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.samples.listForOrder(tenant, id);
  }
}
