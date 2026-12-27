import { Injectable, UnauthorizedException } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request, Response } from "express";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { AuthService } from "../auth.service.js";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator.js";
import { REQUEST_COST_KEY } from "../decorators/request-cost.decorator.js";
import { RequestLimitService, tooManyRequests } from "../request-limit.service.js";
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
 * Requests are counted here too, because this is where it is first known who
 * is asking (`RequestLimitService`).
 *
 * No permission decision is made here — that is Phase 5.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokenService: TokenService,
    private readonly authService: AuthService,
    private readonly limits: RequestLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const cost =
      this.reflector.getAllAndOverride<number | undefined>(REQUEST_COST_KEY, targets) ?? 1;

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      if (cost > 0) this.assertRoom(await this.limits.visitor(request.ip, cost), response);
      return true;
    }

    const token = this.bearerToken(request);
    if (!token) throw this.unauthenticated("Authentication required.");

    const claims = await this.tokenService.verifyAccessToken(token);
    // Beside the session lookup rather than before it, so it adds no wait.
    const counted = this.limits.person(claims.sub, cost);
    const resolved = await this.authService.resolveAuthenticatedUser(claims.sub, claims.sid);
    if (!resolved) throw this.unauthenticated("Session is no longer valid. Sign in again.");

    request.user = resolved.user;
    // May be null: the caller is authenticated but has not chosen a
    // laboratory yet. `TenantContextGuard` decides whether the route allows
    // that; this guard only reports what was resolved.
    request.tenantContext = resolved.tenantContext ?? undefined;
    // Last, so that the refusal is logged with the laboratory's id.
    this.assertRoom(await counted, response);
    return true;
  }

  private assertRoom(wait: number | null, response: Response): void {
    if (wait === null) return;
    response.setHeader("Retry-After", String(wait));
    throw tooManyRequests(wait);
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
