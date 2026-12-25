var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post, Req, Res, UnauthorizedException, } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import { TenantContextService } from "../tenant/tenant-context.service.js";
import { CurrentTenant, TenantOptional } from "../tenant/decorators/tenant.decorators.js";
import { RolesService } from "../roles/roles.service.js";
import { AuthService } from "./auth.service.js";
import { CurrentUser } from "./decorators/current-user.decorator.js";
import { Public } from "./decorators/public.decorator.js";
import { LoginDto } from "./dto/login.dto.js";
import { SelectTenantDto } from "./dto/select-tenant.dto.js";
import { UpdateProfileDto } from "./dto/update-profile.dto.js";
const REFRESH_COOKIE = "labman_refresh";
let AuthController = class AuthController {
    authService;
    tenantContexts;
    rolesService;
    auth;
    isProduction;
    constructor(authService, tenantContexts, rolesService, configService) {
        this.authService = authService;
        this.tenantContexts = tenantContexts;
        this.rolesService = rolesService;
        const config = configService.getOrThrow(APP_CONFIG_KEY);
        this.auth = config.auth;
        this.isProduction = config.nodeEnv === "production";
    }
    async login(dto, request, response) {
        const tokens = await this.authService.login(dto.email, dto.password, this.contextOf(request));
        return this.respondWithTokens(tokens, response);
    }
    async refresh(request, response) {
        const tokens = await this.authService.refresh(this.refreshCookie(request) ?? "", this.contextOf(request));
        return this.respondWithTokens(tokens, response);
    }
    async logout(request, response) {
        await this.authService.logout(this.refreshCookie(request));
        this.clearRefreshCookie(response);
        return { signedOut: true };
    }
    async me(user, tenant) {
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
            name: user?.name,
            phone: user?.phone ?? null,
            activeTenant: tenant
                ? {
                    tenantId: tenant.tenantId,
                    tenantCode: tenant.tenantCode,
                    membershipId: tenant.membershipId,
                    authorizedBranchIds: tenant.authorizedBranchIds,
                    branches,
                    roles,
                    permissions: [...tenant.permissions].sort(),
                }
                : null,
        };
    }
    async updateMe(user, tenant, dto) {
        if (!user)
            throw new UnauthorizedException({ code: ApiErrorCode.UNAUTHENTICATED });
        const updated = await this.authService.updateProfile(user.userId, dto);
        return this.me({
            userId: updated.id,
            email: updated.email,
            name: updated.name,
            phone: updated.phone,
            sessionId: user.sessionId,
        }, tenant);
    }
    async tenants(user) {
        if (!user)
            return { tenants: [] };
        return { tenants: await this.tenantContexts.selectableTenants(user.userId) };
    }
    async selectTenant(dto, user, request, response) {
        const tokens = await this.authService.selectTenant(user.userId, user.sessionId, dto.tenantId, this.contextOf(request));
        return this.respondWithTokens(tokens, response);
    }
    respondWithTokens(tokens, response) {
        response.cookie(REFRESH_COOKIE, tokens.refreshToken, {
            httpOnly: true,
            secure: this.isProduction,
            sameSite: "lax",
            path: "/api/v1/auth",
            expires: tokens.refreshExpiresAt,
        });
        return {
            accessToken: tokens.accessToken,
            tokenType: "Bearer",
            expiresIn: tokens.expiresIn,
            expiresAt: tokens.expiresAt.toISOString(),
        };
    }
    clearRefreshCookie(response) {
        response.clearCookie(REFRESH_COOKIE, {
            httpOnly: true,
            secure: this.isProduction,
            sameSite: "lax",
            path: "/api/v1/auth",
        });
    }
    refreshCookie(request) {
        const cookies = request.cookies;
        const value = cookies?.[REFRESH_COOKIE];
        return typeof value === "string" && value.length > 0 ? value : null;
    }
    contextOf(request) {
        return {
            userAgent: request.header("user-agent") ?? null,
            ipAddress: request.ip ?? null,
        };
    }
};
__decorate([
    Public(),
    Post("login"),
    HttpCode(HttpStatus.OK),
    __param(0, Body()),
    __param(1, Req()),
    __param(2, Res({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [LoginDto, Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "login", null);
__decorate([
    Public(),
    Post("refresh"),
    HttpCode(HttpStatus.OK),
    __param(0, Req()),
    __param(1, Res({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "refresh", null);
__decorate([
    Public(),
    Post("logout"),
    HttpCode(HttpStatus.OK),
    __param(0, Req()),
    __param(1, Res({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "logout", null);
__decorate([
    TenantOptional(),
    Get("me"),
    __param(0, CurrentUser()),
    __param(1, CurrentTenant()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "me", null);
__decorate([
    TenantOptional(),
    Patch("me"),
    __param(0, CurrentUser()),
    __param(1, CurrentTenant()),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object, UpdateProfileDto]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "updateMe", null);
__decorate([
    TenantOptional(),
    Get("tenants"),
    __param(0, CurrentUser()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "tenants", null);
__decorate([
    TenantOptional(),
    Post("tenants/select"),
    HttpCode(HttpStatus.OK),
    __param(0, Body()),
    __param(1, CurrentUser()),
    __param(2, Req()),
    __param(3, Res({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [SelectTenantDto, Object, Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "selectTenant", null);
AuthController = __decorate([
    Controller({ path: "auth", version: "1" }),
    __metadata("design:paramtypes", [AuthService,
        TenantContextService,
        RolesService,
        ConfigService])
], AuthController);
export { AuthController };
//# sourceMappingURL=auth.controller.js.map