import { ForbiddenException, Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";

import { IS_PUBLIC_KEY } from "../../auth/decorators/public.decorator.js";
import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { TENANT_OPTIONAL_KEY } from "../decorators/tenant.decorators.js";

/**
 * Requires an active tenant on every route that has not opted out.
 *
 * The context itself is resolved during authentication, where the session row
 * is already being read — see `AuthService.resolveAuthenticatedUser`. Doing
 * it there rather than here keeps it to one database round trip and, more
 * importantly, removes any dependence on the order in which Nest happens to
 * run two global guards.
 *
 * This guard is the gate, not the resolver: it refuses a request that has no
 * usable tenancy behind it.
 */
@Injectable()
export class TenantContextGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(TENANT_OPTIONAL_KEY, targets)) return true;

    const request = context.switchToHttp().getRequest<Request>();
    if (!request.tenantContext) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message:
          "No active laboratory selected for this session. " +
          "Choose one with POST /api/v1/tenants/select.",
      });
    }

    return true;
  }
}
