import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";
import { TenantContextService } from "../tenant/tenant-context.service.js";
import { CurrentTenant, TenantOptional } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { RolesService } from "../roles/roles.service.js";
import { AuthService } from "./auth.service.js";
import type { AuthTokens, SignInContext } from "./auth.service.js";
import { CredentialsService } from "./credentials.service.js";
import { CurrentUser } from "./decorators/current-user.decorator.js";
import { Public } from "./decorators/public.decorator.js";
import {
  ChangePasswordDto,
  ConfirmPasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  TwoStepCodeDto,
} from "./dto/credentials.dto.js";
import { LoginDto } from "./dto/login.dto.js";
import { SelectTenantDto } from "./dto/select-tenant.dto.js";
import { UpdateProfileDto } from "./dto/update-profile.dto.js";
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
    private readonly credentials: CredentialsService,
    private readonly tenantContexts: TenantContextService,
    private readonly rolesService: RolesService,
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
    const tokens = await this.authService.login(
      dto.email,
      dto.password,
      this.contextOf(request),
      dto.code,
    );
    return this.respondWithTokens(tokens, response);
  }

  /** What the sign-in screen may offer before anybody has signed in. */
  @Public()
  @Get("options")
  options() {
    return { passwordResetByEmail: this.credentials.resetAvailable() };
  }

  /** The same answer whether or not the address belongs to anybody. */
  @Public()
  @Post("forgot-password")
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.credentials.requestReset(dto.email);
    return { requested: true };
  }

  @Public()
  @Post("reset-password")
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordDto, @Req() request: Request) {
    await this.credentials.completeReset(dto.token, dto.newPassword, this.contextOf(request));
    return { changed: true };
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
   * The authenticated caller's identity, and — once a laboratory is chosen —
   * their access inside it.
   *
   * `roles` is named, read-only access, exactly like `permissions` and
   * `branches` beside it: it answers "what am I called here", never "what
   * may I do" — that question is `permissions`', and the client must keep
   * asking it rather than branching on a role's name
   * (`docs/UI_IMPLEMENTATION_PLAN.md` §O.2). No permission code guards any
   * of the three: the resource is the caller's own membership, the same
   * carve-out that lets this route itself run with none.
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
    //
    // `membershipId` is nullable on `TenantContext` only for `systemContext`
    // — the delivery worker and the public report link, neither of which
    // reaches this request-scoped route — so a real session with a tenant
    // always has one. The `?? []` is defensive rather than reachable.
    const [branches, roles] = tenant
      ? await Promise.all([
          this.tenantContexts.authorizedBranches(tenant),
          tenant.membershipId
            ? this.rolesService.namesForMembership(tenant, tenant.membershipId)
            : Promise.resolve([]),
        ])
      : [[], []];

    return {
      userId: user?.userId,
      email: user?.email,
      // Their own name and telephone number. Absent from this payload until
      // 2026-12-25, which is why `/profile` and the user menu both had to
      // render an email address where a name belongs
      // (docs/UI_IMPLEMENTATION_PLAN.md §O.1 — the gap this closes).
      name: user?.name,
      phone: user?.phone ?? null,
      // Null when the session has no laboratory chosen yet. The client uses
      // this to decide whether to show a selection screen.
      activeTenant: tenant
        ? {
            tenantId: tenant.tenantId,
            tenantCode: tenant.tenantCode,
            membershipId: tenant.membershipId,
            // Whose account it is: the plan, the agreements and the way out are theirs.
            isOwner: tenant.isOwner,
            authorizedBranchIds: tenant.authorizedBranchIds,
            branches,
            // The roles granting the permissions below, named for display
            // only (docs/UI_IMPLEMENTATION_PLAN.md §O.1). A membership can
            // hold more than one; order is alphabetical, same as `roles`'s
            // own list screen.
            roles,
            // For rendering only — which buttons to show. The server checks
            // permissions again on every request regardless of what the
            // client believes, and Phase 13 will cache this snapshot for
            // offline use under the same rule: it may hide an action, never
            // authorise one (docs/PRD.md §12, docs/MULTI_TENANCY.md §19).
            permissions: [...tenant.permissions].sort(),
          }
        : null,
      closedLaboratories:
        tenant || !user ? [] : await this.tenantContexts.closedLaboratories(user.userId),
    };
  }

  /**
   * Change your own name, address or telephone number (docs/API.md §10).
   *
   * No permission code, for the reason `GET /auth/me` has none: the resource
   * is the caller's own identity. `@TenantOptional()` for the same reason —
   * somebody who has not chosen a laboratory yet still owns their account.
   *
   * It answers with the same shape `GET /auth/me` does, so the client
   * replaces its session snapshot from the response rather than re-reading
   * it. Roles, branches, status and password are **not** here; see
   * `UpdateProfileDto`.
   */
  @TenantOptional()
  @Patch("me")
  async updateMe(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @CurrentTenant() tenant: TenantContext | undefined,
    @Body() dto: UpdateProfileDto,
    @Req() request: Request,
  ) {
    // Unreachable: `JwtAuthGuard` is global and this route is not `@Public()`.
    if (!user) throw new UnauthorizedException({ code: ApiErrorCode.UNAUTHENTICATED });

    const updated = await this.authService.updateProfile(user.userId, dto, this.contextOf(request));
    return this.me(
      {
        userId: updated.id,
        email: updated.email,
        name: updated.name,
        phone: updated.phone,
        sessionId: user.sessionId,
      },
      tenant,
    );
  }

  // The caller's own credentials (docs/API.md §9.1). No permission code, for
  // the reason `GET /auth/me` has none; the password is asked for instead.

  @TenantOptional()
  @Post("me/password")
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Req() request: Request,
  ) {
    await this.credentials.changePassword(
      user.userId,
      user.sessionId,
      dto.currentPassword,
      dto.newPassword,
      this.contextOf(request),
    );
    return { changed: true };
  }

  @TenantOptional()
  @Get("me/two-step")
  twoStep(@CurrentUser() user: AuthenticatedUser) {
    return this.credentials.twoStepStatus(user.userId);
  }

  @TenantOptional()
  @Post("me/two-step/setup")
  @HttpCode(HttpStatus.OK)
  beginTwoStep(@CurrentUser() user: AuthenticatedUser, @Body() dto: ConfirmPasswordDto) {
    return this.credentials.beginTwoStep(user.userId, dto.password);
  }

  @TenantOptional()
  @Post("me/two-step/enable")
  @HttpCode(HttpStatus.OK)
  enableTwoStep(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TwoStepCodeDto,
    @Req() request: Request,
  ) {
    return this.credentials.enableTwoStep(user.userId, dto.code, this.contextOf(request));
  }

  @TenantOptional()
  @Post("me/two-step/disable")
  @HttpCode(HttpStatus.OK)
  async disableTwoStep(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ConfirmPasswordDto,
    @Req() request: Request,
  ) {
    await this.credentials.disableTwoStep(user.userId, dto.password, this.contextOf(request));
    return { enabled: false };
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
