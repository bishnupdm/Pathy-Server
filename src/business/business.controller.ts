import { Controller, Get, Query } from "@nestjs/common";

import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { BusinessService } from "./business.service.js";
import { BusinessQueryDto, ReferralQueryDto } from "./dto/business.dto.js";

/** Business figures (docs/API.md §23.2). Read-only. */
@Controller({ path: "business", version: "1" })
export class BusinessController {
  constructor(private readonly business: BusinessService) {}

  @RequirePermissions("business:read")
  @Get("daily")
  daily(@CurrentTenant() tenant: TenantContext, @Query() query: BusinessQueryDto) {
    return this.business.daily(tenant, query);
  }

  @RequirePermissions("business:read")
  @Get("analysis")
  analysis(@CurrentTenant() tenant: TenantContext, @Query() query: BusinessQueryDto) {
    return this.business.analysis(tenant, query);
  }

  @RequirePermissions("business:read")
  @Get("referrals")
  async referrals(@CurrentTenant() tenant: TenantContext, @Query() query: ReferralQueryDto) {
    const { rows, meta } = await this.business.referrals(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("business:read")
  @Get("referrals/summary")
  referralSummary(@CurrentTenant() tenant: TenantContext, @Query() query: ReferralQueryDto) {
    return this.business.referralSummary(tenant, query);
  }
}
