import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Put } from "@nestjs/common";

import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { ExternalTestMappingsService } from "../external-test-mappings.service.js";
import {
  SetExternalTestMappingStatusDto,
  UpdateExternalTestMappingDto,
} from "../dto/external-test-mapping.dto.js";

/**
 * One external test mapping, addressed on its own (docs/API.md §22).
 *
 * Creation and listing hang off the laboratory — `POST
 * /external-laboratories/:id/tests` — because a mapping only means anything
 * as one laboratory's arrangement. Editing addresses the row directly, so a
 * screen holding a mapping does not have to carry its laboratory's id as
 * well, which is the same shape `/test-parameters/:id` uses against a test.
 */
@Controller({ path: "external-test-mappings", version: "1" })
export class ExternalTestMappingsController {
  constructor(private readonly mappings: ExternalTestMappingsService) {}

  @RequirePermissions("externallab:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.mappings.findOne(tenant, id);
  }

  @RequirePermissions("externallab:manage")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateExternalTestMappingDto,
  ) {
    return this.mappings.update(tenant, id, dto);
  }

  @RequirePermissions("externallab:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetExternalTestMappingStatusDto,
  ) {
    return this.mappings.setStatus(tenant, id, dto.status);
  }
}
