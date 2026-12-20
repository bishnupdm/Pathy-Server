import { Controller, Get, Query } from "@nestjs/common";

import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ReportRegisterService } from "./report-register.service.js";
import {
  ReportRegisterQueryDto,
  ReportRegisterSummaryQueryDto,
} from "./dto/report-register.dto.js";

/**
 * The reporting register (`docs/API.md` §20.1).
 *
 * Two reads and nothing else — it writes nothing, owns no table and has no
 * `:id` route, because a row here *is* an order and `GET /orders/:id`
 * already answers for one.
 *
 * ## Its own path, not `/reports/register`
 *
 * `ReportLifecycleController` declares `@Get(":id")` with a `ParseUUIDPipe`,
 * so a literal segment under `reports` would resolve only as long as it
 * stayed declared above that route — a correct-today ordering that the next
 * person to reorder a controller breaks silently. A path of its own cannot
 * be broken that way.
 *
 * ## Not gated on the `reports` feature
 *
 * `@RequiresFeature("reports")` sits on the routes that **render** — a PDF
 * needs Chromium and storage that keeps a file permanently, which is what
 * that flag is about. This renders nothing and reads no file, and
 * `GET /reports` is ungated for the same reason. Gating it would hide the
 * day's work from a laboratory that simply cannot produce PDFs, including
 * the three stages that are about results rather than documents — and
 * results are not a premium feature.
 *
 * ## `report:read`, and only that
 *
 * A row carries no money, no result value and no clinical finding: it says
 * which registration is where in the reporting cycle, which is what
 * `report:read` already describes. The screen's own actions — entering a
 * result, generating, releasing, delivering — each re-check their own grant
 * on the endpoint that performs them, and `useAuth().can(...)` in the
 * browser hides them but authorises nothing (`docs/UI_UX.md` §9.1).
 */
@Controller({ path: "report-register", version: "1" })
export class ReportRegisterController {
  constructor(private readonly register: ReportRegisterService) {}

  @RequirePermissions("report:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: ReportRegisterQueryDto) {
    const { rows, meta } = await this.register.list(tenant, query);
    return withMeta(rows, meta);
  }

  /**
   * The stage counts for the same window and the same filters.
   *
   * Separate from the list so the list stays an ordinary paginated endpoint
   * of the shape `docs/API.md` describes — `{ data, meta: { page, pageSize,
   * total, hasMore } }` — rather than growing a second payload inside its
   * envelope. Both the tab row and the statistics panel read this one
   * response, so neither can report a figure the other does not.
   */
  @RequirePermissions("report:read")
  @Get("summary")
  summary(@CurrentTenant() tenant: TenantContext, @Query() query: ReportRegisterSummaryQueryDto) {
    return this.register.summary(tenant, query);
  }
}
