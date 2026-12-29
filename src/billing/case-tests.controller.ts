import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from "@nestjs/common";

import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { CaseTestsService } from "./case-tests.service.js";
import { ChangeCaseTestsDto } from "./dto/billing.dto.js";

/**
 * Changing what a case is for (docs/API.md §15).
 *
 * `order:update`, and `billing:create` as well when the case has a bill, which the
 * service asks once it knows.
 */
@Controller({ path: "orders", version: "1" })
export class CaseTestsController {
  constructor(private readonly tests: CaseTestsService) {}

  @RequirePermissions("order:update")
  @Post(":id/tests")
  @HttpCode(HttpStatus.OK)
  change(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ChangeCaseTestsDto,
  ) {
    return this.tests.change(tenant, id, dto);
  }
}
