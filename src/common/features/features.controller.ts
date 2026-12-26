import { Controller, Get } from "@nestjs/common";

import { CurrentTenant, TenantOptional } from "../../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { FeaturesService } from "./features.service.js";
import type { FeatureView } from "./features.service.js";

/**
 * What this deployment can do (`docs/API.md`).
 *
 * `@TenantOptional` because a feature is a property of the installation and
 * not of the laboratory: the answer is the same before and after a tenant is
 * selected, and the shell needs it to render its navigation either way.
 *
 * No `@RequirePermissions`, for the same reason `/auth/me` has none — it
 * describes the session's surroundings rather than a resource. There is
 * deliberately no new permission code for it: a user who cannot be told
 * which screens exist would see them fail instead.
 *
 * The list is never filtered. A disabled feature is returned *with its
 * reason*, because a client that merely omitted it could not tell "this
 * laboratory has not bought reports" from "you may not see reports" — the
 * same argument `GET /orders/:id/delivery-channels` already makes for
 * channels.
 */
@Controller({ path: "capabilities", version: "1" })
export class FeaturesController {
  constructor(private readonly features: FeaturesService) {}

  @TenantOptional()
  @Get()
  list(@CurrentTenant() tenant: TenantContext | undefined): { features: readonly FeatureView[] } {
    return { features: this.features.describe(tenant) };
  }
}
