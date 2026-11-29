import { ForbiddenException, Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { REQUIRED_PERMISSIONS_KEY } from "../decorators/require-permissions.decorator.js";

/**
 * Enforces `@RequirePermissions` (docs/PHASES.md §11).
 *
 * Runs last in the chain, after identity and tenancy are established, because
 * a permission only means anything relative to a tenancy: the same user may
 * verify results at one laboratory and only read them at another.
 *
 * The permission set itself is resolved during authentication, alongside the
 * tenant context, so this guard performs no query of its own.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(REQUIRED_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!required || required.length === 0) return true;

    const tenantContext = context.switchToHttp().getRequest<Request>().tenantContext;

    // Unreachable through the normal chain — a route declaring permissions is
    // tenant-scoped, so TenantContextGuard has already refused. Checked
    // anyway: the alternative is reading permissions off undefined and
    // failing open.
    if (!tenantContext) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: "No active laboratory selected for this session.",
      });
    }

    const missing = required.filter((code) => !tenantContext.permissions.has(code));
    if (missing.length > 0) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: `Missing required permission: ${missing.join(", ")}.`,
      });
    }

    return true;
  }
}
