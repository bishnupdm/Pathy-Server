import { Controller, Get, Query } from "@nestjs/common";

import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { DashboardService } from "./dashboard.service.js";
import { DashboardQueryDto } from "./dto/dashboard.dto.js";

/**
 * The operational dashboard (docs/PHASES.md §25, docs/DESIGN.md §25).
 *
 * ## Why one permission and not six
 *
 * `@RequirePermissions` requires *all* the codes it names, so demanding
 * `order:read` **and** `sample:read` **and** `billing:read` here would hand
 * a 403 to every role that holds some but not all of them — a sample
 * collector, for instance, whose whole working day this screen is meant to
 * open on.
 *
 * So the endpoint requires only `dashboard:read`, and the *service* omits
 * any section the caller may not see. That is what §25 means by the queries
 * being permission-aware: authority shapes the answer rather than gating
 * the door. Every section is still governed by the same code that governs
 * the screen it links to, so nothing here reveals a figure its own screen
 * would refuse.
 */
@Controller({ path: "dashboard", version: "1" })
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @RequirePermissions("dashboard:read")
  @Get()
  summary(@CurrentTenant() tenant: TenantContext, @Query() query: DashboardQueryDto) {
    return this.dashboard.summary(tenant, query);
  }

  /**
   * The Getting started guide. Its steps are laboratory settings for the most
   * part, so it takes the code that changes them.
   */
  @RequirePermissions("tenant:manage")
  @Get("getting-started")
  gettingStarted(@CurrentTenant() tenant: TenantContext) {
    return this.dashboard.gettingStarted(tenant);
  }
}
