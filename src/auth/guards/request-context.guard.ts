import { Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";

import { PermissionGuard } from "../../roles/guards/permission.guard.js";
import { TenantContextGuard } from "../../tenant/guards/tenant-context.guard.js";
import { JwtAuthGuard } from "./jwt-auth.guard.js";

/**
 * The request pipeline from docs/PHASES.md §10, as a single global guard:
 *
 *   Request → Auth → User → Membership → TenantContext → Permission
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
 * The permission gate runs last: a permission only means something relative
 * to a tenancy, since the same user may verify results at one laboratory and
 * only read them at another.
 */
@Injectable()
export class RequestContextGuard implements CanActivate {
  constructor(
    private readonly authentication: JwtAuthGuard,
    private readonly tenancy: TenantContextGuard,
    private readonly permissions: PermissionGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    return (
      (await this.authentication.canActivate(context)) &&
      this.tenancy.canActivate(context) &&
      this.permissions.canActivate(context)
    );
  }
}
