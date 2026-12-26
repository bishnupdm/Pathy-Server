import { Controller, Get, Query } from "@nestjs/common";

import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { AuditService } from "./audit.service.js";
import { AuditQueryDto } from "./dto/audit.dto.js";

/** The activity log is read and never written here (docs/API.md §24). */
@Controller({ path: "audit-logs", version: "1" })
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @RequirePermissions("audit:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: AuditQueryDto) {
    const { rows, meta } = await this.audit.list(tenant, query);
    return withMeta(rows, meta);
  }
}
