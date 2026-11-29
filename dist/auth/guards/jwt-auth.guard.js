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
import { TokenService } from "../token.service.js";
let JwtAuthGuard = class JwtAuthGuard {
    reflector;
    tokenService;
    authService;
    constructor(reflector, tokenService, authService) {
        this.reflector = reflector;
        this.tokenService = tokenService;
        this.authService = authService;
    }
    async canActivate(context) {
        const isPublic = this.reflector.getAllAndOverride(IS_PUBLIC_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (isPublic)
            return true;
        const request = context.switchToHttp().getRequest();
        const token = this.bearerToken(request);
        if (!token)
            throw this.unauthenticated("Authentication required.");
        const claims = await this.tokenService.verifyAccessToken(token);
        const resolved = await this.authService.resolveAuthenticatedUser(claims.sub, claims.sid);
        if (!resolved)
            throw this.unauthenticated("Session is no longer valid. Sign in again.");
        request.user = resolved.user;
        request.tenantContext = resolved.tenantContext ?? undefined;
        return true;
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
        AuthService])
], JwtAuthGuard);
export { JwtAuthGuard };
//# sourceMappingURL=jwt-auth.guard.js.map