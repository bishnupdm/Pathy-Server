var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { IS_PUBLIC_KEY } from "../../auth/decorators/public.decorator.js";
import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { TENANT_OPTIONAL_KEY } from "../decorators/tenant.decorators.js";
let TenantContextGuard = class TenantContextGuard {
    reflector;
    constructor(reflector) {
        this.reflector = reflector;
    }
    canActivate(context) {
        const targets = [context.getHandler(), context.getClass()];
        if (this.reflector.getAllAndOverride(IS_PUBLIC_KEY, targets))
            return true;
        if (this.reflector.getAllAndOverride(TENANT_OPTIONAL_KEY, targets))
            return true;
        const request = context.switchToHttp().getRequest();
        if (!request.tenantContext) {
            throw new ForbiddenException({
                code: ApiErrorCode.FORBIDDEN,
                message: "No active laboratory selected for this session. " +
                    "Choose one with POST /api/v1/tenants/select.",
            });
        }
        return true;
    }
};
TenantContextGuard = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [Reflector])
], TenantContextGuard);
export { TenantContextGuard };
//# sourceMappingURL=tenant-context.guard.js.map