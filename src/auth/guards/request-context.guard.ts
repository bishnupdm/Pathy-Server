import { Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";

import { FeatureGuard } from "../../common/features/feature.guard.js";
import { PermissionGuard } from "../../roles/guards/permission.guard.js";
import { TenantContextGuard } from "../../tenant/guards/tenant-context.guard.js";
import { JwtAuthGuard } from "./jwt-auth.guard.js";

/**
 * The request pipeline from docs/PHASES.md §10, as a single global guard:
 *
 *   Request → Auth → User → Membership → TenantContext → Permission → Feature
 *
 * Nest runs multiple `APP_GUARD` providers in registration order, which across
 * modules follows module initialisation order — an implicit dependency that
 * is easy to disturb by reordering an `imports` array. Registering the two
 * separately did exactly that: the tenant guard ran first and refused every
 * request with 403 before authentication had established who was asking.
 *
 * Composing them here makes the order explicit and local. Authentication runs
 * first and populates both the caller and their tenant context; the tenant
 * gate then decides whether this route may proceed without one.
 *
 * The permission gate runs next-to-last: a permission only means something
 * relative to a tenancy, since the same user may verify results at one
 * laboratory and only read them at another.
 *
 * The feature gate runs last, and that order is deliberate. A permission is
 * about the caller; a feature is about the deployment. Checking entitlement
 * first would tell a caller who could not have performed the operation
 * anyway what this laboratory has not bought — the same disclosure the
 * 404-not-403 rule exists to prevent. Refuse for the missing permission
 * first; only a caller who would otherwise have succeeded sees the 402.
 */
@Injectable()
export class RequestContextGuard implements CanActivate {
  constructor(
    private readonly authentication: JwtAuthGuard,
    private readonly tenancy: TenantContextGuard,
    private readonly permissions: PermissionGuard,
    private readonly features: FeatureGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    return (
      (await this.authentication.canActivate(context)) &&
      this.tenancy.canActivate(context) &&
      this.permissions.canActivate(context) &&
      this.features.canActivate(context)
    );
  }
}
