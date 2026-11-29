import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";

import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import { TenantContextService } from "../tenant/tenant-context.service.js";
import { CurrentTenant, TenantOptional } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { AuthService } from "./auth.service.js";
import type { AuthTokens, SignInContext } from "./auth.service.js";
import { CurrentUser } from "./decorators/current-user.decorator.js";
import { Public } from "./decorators/public.decorator.js";
import { LoginDto } from "./dto/login.dto.js";
import { SelectTenantDto } from "./dto/select-tenant.dto.js";
import type { AuthenticatedUser } from "./types/authenticated-user.js";

/** Name of the httpOnly cookie carrying the refresh token. */
const REFRESH_COOKIE = "labman_refresh";

/**
 * Authentication endpoints.
 *
 * The two tokens travel differently on purpose. The access token is returned
 * in the body for the client to hold in memory and send as a bearer header;
 * the refresh token is set as an httpOnly cookie, unreadable by JavaScript,
 * so a cross-site scripting flaw cannot exfiltrate the long-lived credential.
 * The cookie is scoped to the refresh and logout paths, so it is not attached
 * to ordinary API calls.
 */
@Controller({ path: "auth", version: "1" })
export class AuthController {
  private readonly auth: AppEnvironment["auth"];
  private readonly isProduction: boolean;

  constructor(
    private readonly authService: AuthService,
    private readonly tenantContexts: TenantContextService,
    configService: ConfigService,
  ) {
    const config = configService.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
    this.auth = config.auth;
    this.isProduction = config.nodeEnv === "production";
  }

  @Public()
  @Post("login")
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const tokens = await this.authService.login(dto.email, dto.password, this.contextOf(request));
    return this.respondWithTokens(tokens, response);
  }

  /**
   * Public because the expired access token is not the credential here — the
   * refresh cookie is, and it is verified against the sessions table.
   */
  @Public()
  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const tokens = await this.authService.refresh(
      this.refreshCookie(request) ?? "",
      this.contextOf(request),
    );
    return this.respondWithTokens(tokens, response);
  }

  /**
   * Public and idempotent: a client whose access token has already expired
   * must still be able to end its session, and signing out twice is not an
   * error.
   */
  @Public()
  @Post("logout")
  @HttpCode(HttpStatus.OK)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.authService.logout(this.refreshCookie(request));
    this.clearRefreshCookie(response);

    return { signedOut: true };
  }

  /**
   * The authenticated caller's identity.
   *
   * Identity only — no tenant memberships, no roles, no permissions. Which
   * laboratories this user may enter is Phase 4's question, and answering it
   * here would hand the client a tenant list before any tenant authorisation
   * exists (docs/PHASES.md §9).
   */
  @TenantOptional()
  @Get("me")
  async me(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentTenant() tenant: TenantContext | undefined,
  ) {
    // Named branches for the client to offer as a choice. Ids alone are what
    // authorisation needs, and what `TenantContext` therefore carries; a
    // person choosing where a visit takes place needs the name
    // (docs/DESIGN.md §63).
    const branches = tenant ? await this.tenantContexts.authorizedBranches(tenant) : [];

    return {
      userId: user?.userId,
      email: user?.email,
      // Null when the session has no laboratory chosen yet. The client uses
      // this to decide whether to show a selection screen.
      activeTenant: tenant
        ? {
            tenantId: tenant.tenantId,
            tenantCode: tenant.tenantCode,
            membershipId: tenant.membershipId,
            authorizedBranchIds: tenant.authorizedBranchIds,
            branches,
            // For rendering only — which buttons to show. The server checks
            // permissions again on every request regardless of what the
            // client believes, and Phase 13 will cache this snapshot for
            // offline use under the same rule: it may hide an action, never
            // authorise one (docs/PRD.md §12, docs/MULTI_TENANCY.md §19).
            permissions: [...tenant.permissions].sort(),
          }
        : null,
    };
  }

  /**
   * Laboratories this user may work in.
   *
   * Lists only the caller's own active memberships — it is not a directory of
   * tenants on the platform.
   */
  @TenantOptional()
  @Get("tenants")
  async tenants(@CurrentUser() user: AuthenticatedUser | undefined) {
    if (!user) return { tenants: [] };
    return { tenants: await this.tenantContexts.selectableTenants(user.userId) };
  }

  /**
   * Choose the laboratory this session works in.
   *
   * Rotates the session, so any access token still in flight for the previous
   * context stops working at once — there is no window in which a token
   * issued under one laboratory operates under another.
   */
  @TenantOptional()
  @Post("tenants/select")
  @HttpCode(HttpStatus.OK)
  async selectTenant(
    @Body() dto: SelectTenantDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const tokens = await this.authService.selectTenant(
      user.userId,
      user.sessionId,
      dto.tenantId,
      this.contextOf(request),
    );

    return this.respondWithTokens(tokens, response);
  }

  private respondWithTokens(tokens: AuthTokens, response: Response) {
    response.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      httpOnly: true,
      // Always secure in production; relaxed on localhost, where a developer
      // has no TLS and browsers treat localhost as a secure context anyway.
      secure: this.isProduction,
      sameSite: "lax",
      path: "/api/v1/auth",
      expires: tokens.refreshExpiresAt,
    });

    return {
      accessToken: tokens.accessToken,
      tokenType: "Bearer",
      expiresIn: tokens.expiresIn,
      // Absolute expiry, so the offline shell can enforce its grace period
      // without a clock negotiation (docs/MULTI_TENANCY.md §18).
      expiresAt: tokens.expiresAt.toISOString(),
    };
  }

  private clearRefreshCookie(response: Response): void {
    response.clearCookie(REFRESH_COOKIE, {
      httpOnly: true,
      secure: this.isProduction,
      sameSite: "lax",
      path: "/api/v1/auth",
    });
  }

  private refreshCookie(request: Request): string | null {
    const cookies = request.cookies as Record<string, string> | undefined;
    const value = cookies?.[REFRESH_COOKIE];
    return typeof value === "string" && value.length > 0 ? value : null;
  }

  private contextOf(request: Request): SignInContext {
    return {
      userAgent: request.header("user-agent") ?? null,
      ipAddress: request.ip ?? null,
    };
  }
}
