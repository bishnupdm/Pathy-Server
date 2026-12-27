var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { AuthService } from "../auth.service.js";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator.js";
import { REQUEST_COST_KEY } from "../decorators/request-cost.decorator.js";
import { RequestLimitService, tooManyRequests } from "../request-limit.service.js";
import { TokenService } from "../token.service.js";
let JwtAuthGuard = class JwtAuthGuard {
    reflector;
    tokenService;
    authService;
    limits;
    constructor(reflector, tokenService, authService, limits) {
        this.reflector = reflector;
        this.tokenService = tokenService;
        this.authService = authService;
        this.limits = limits;
    }
    async canActivate(context) {
        const targets = [context.getHandler(), context.getClass()];
        const request = context.switchToHttp().getRequest();
        const response = context.switchToHttp().getResponse();
        const cost = this.reflector.getAllAndOverride(REQUEST_COST_KEY, targets) ?? 1;
        if (this.reflector.getAllAndOverride(IS_PUBLIC_KEY, targets)) {
            if (cost > 0)
                this.assertRoom(await this.limits.visitor(request.ip, cost), response);
            return true;
        }
        const token = this.bearerToken(request);
        if (!token)
            throw this.unauthenticated("Authentication required.");
        const claims = await this.tokenService.verifyAccessToken(token);
        const counted = this.limits.person(claims.sub, cost);
        const resolved = await this.authService.resolveAuthenticatedUser(claims.sub, claims.sid);
        if (!resolved)
            throw this.unauthenticated("Session is no longer valid. Sign in again.");
        request.user = resolved.user;
        request.tenantContext = resolved.tenantContext ?? undefined;
        this.assertRoom(await counted, response);
        return true;
    }
    assertRoom(wait, response) {
        if (wait === null)
            return;
        response.setHeader("Retry-After", String(wait));
        throw tooManyRequests(wait);
    }
    bearerToken(request) {
        const header = request.header("authorization");
        if (!header)
            return null;
        const [scheme, value] = header.split(" ");
        if (scheme?.toLowerCase() !== "bearer" || !value)
            return null;
        return value.trim();
    }
    unauthenticated(message) {
        return new UnauthorizedException({ code: ApiErrorCode.UNAUTHENTICATED, message });
    }
};
JwtAuthGuard = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [Reflector,
        TokenService,
        AuthService,
        RequestLimitService])
], JwtAuthGuard);
export { JwtAuthGuard };
//# sourceMappingURL=jwt-auth.guard.js.map