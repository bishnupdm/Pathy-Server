import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";

import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { VisitsService } from "./visits.service.js";
import {
  CreateVisitDto,
  SetVisitStatusDto,
  UpdateVisitDto,
  VisitQueryDto,
} from "./dto/visit.dto.js";

/**
 * Visits (docs/DATABASE.md §18, docs/PHASES.md §13).
 *
 * Visits are branch-owned as well as tenant-owned, so these routes enforce
 * both axes: the tenant through `TenantScopedRepository`, and the branch
 * through the caller's `authorizedBranchIds`. Belonging to a laboratory is
 * not permission to see what happens at every one of its locations
 * (docs/MULTI_TENANCY.md §11, §12).
 *
 * A visit is never deleted — orders will reference it from Phase 8. It is
 * cancelled instead (docs/DATABASE.md §43).
 */
@Controller({ path: "visits", version: "1" })
export class VisitsController {
  constructor(private readonly visits: VisitsService) {}

  @RequirePermissions("visit:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: VisitQueryDto) {
    const { rows, meta } = await this.visits.list(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("visit:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.visits.findOne(tenant, id);
  }

  @RequirePermissions("visit:create")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateVisitDto) {
    return this.visits.create(tenant, dto);
  }

  @RequirePermissions("visit:update")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateVisitDto,
  ) {
    return this.visits.update(tenant, id, dto);
  }

  @RequirePermissions("visit:update")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetVisitStatusDto,
  ) {
    return this.visits.setStatus(tenant, id, dto.status);
  }
}
