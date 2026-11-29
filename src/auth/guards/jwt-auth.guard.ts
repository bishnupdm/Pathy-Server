import { Injectable, UnauthorizedException } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { AuthService } from "../auth.service.js";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator.js";
import { TokenService } from "../token.service.js";

/**
 * Default-deny authentication.
 *
 * Registered globally, so a route is protected unless it is explicitly
 * `@Public()`. Two things are checked, and both matter:
 *
 * 1. the token's signature and expiry — cheap, stateless; and
 * 2. that the session behind it is still live — a database read.
 *
 * The second is what makes revocation real. Skipping it would leave a
 * revoked session working until its access token expired, which is precisely
 * the failure mode that makes stateless tokens unsafe for a system where an
 * administrator must be able to cut off access now
 * (docs/MULTI_TENANCY.md §19, docs/PRD.md §15).
 *
 * It also attaches the request's `TenantContext`, resolved from the same
 * session row, so tenancy costs no extra round trip and does not depend on
 * the order Nest runs two global guards. Deciding whether a route may
 * proceed without a tenant is `TenantContextGuard`'s job, not this one's.
 *
 * No permission decision is made here — that is Phase 5.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokenService: TokenService,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const token = this.bearerToken(request);
    if (!token) throw this.unauthenticated("Authentication required.");

    const claims = await this.tokenService.verifyAccessToken(token);
    const resolved = await this.authService.resolveAuthenticatedUser(claims.sub, claims.sid);
    if (!resolved) throw this.unauthenticated("Session is no longer valid. Sign in again.");

    request.user = resolved.user;
    // May be null: the caller is authenticated but has not chosen a
    // laboratory yet. `TenantContextGuard` decides whether the route allows
    // that; this guard only reports what was resolved.
    request.tenantContext = resolved.tenantContext ?? undefined;
    return true;
  }

  private bearerToken(request: Request): string | null {
    const header = request.header("authorization");
    if (!header) return null;

    const [scheme, value] = header.split(" ");
    // Scheme comparison is case-insensitive per RFC 7235.
    if (scheme?.toLowerCase() !== "bearer" || !value) return null;

    return value.trim();
  }

  private unauthenticated(message: string): UnauthorizedException {
    return new UnauthorizedException({ code: ApiErrorCode.UNAUTHENTICATED, message });
  }
}
