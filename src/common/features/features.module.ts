import { Global, Module } from "@nestjs/common";

import { FeatureGuard } from "./feature.guard.js";
import { FeaturesController } from "./features.controller.js";
import { FeaturesService } from "./features.service.js";
import { PlanLimitsService } from "./plan-limits.service.js";

/**
 * Deployment entitlements.
 *
 * `@Global` and exporting both the service and the guard, because
 * `@RequiresFeature` can appear on any controller in any module and
 * `RequestContextGuard` composes the guard directly — the same arrangement
 * `RolesModule` uses for `PermissionGuard`, and for the same reason: a
 * cross-cutting gate registered per module ends up ordered by module
 * initialisation, which is an implicit dependency nobody can see.
 *
 * It binds no `APP_GUARD` of its own. The composed guard runs it last, so a
 * caller is refused for lacking permission before being told what the
 * laboratory has not bought.
 */
@Global()
@Module({
  controllers: [FeaturesController],
  providers: [FeaturesService, FeatureGuard, PlanLimitsService],
  exports: [FeaturesService, FeatureGuard, PlanLimitsService],
})
export class FeaturesModule {}
