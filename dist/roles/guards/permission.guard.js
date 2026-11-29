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
import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { REQUIRED_PERMISSIONS_KEY } from "../decorators/require-permissions.decorator.js";
let PermissionGuard = class PermissionGuard {
    reflector;
    constructor(reflector) {
        this.reflector = reflector;
    }
    canActivate(context) {
        const required = this.reflector.getAllAndOverride(REQUIRED_PERMISSIONS_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (!required || required.length === 0)
            return true;
        const tenantContext = context.switchToHttp().getRequest().tenantContext;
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
};
PermissionGuard = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [Reflector])
], PermissionGuard);
export { PermissionGuard };
//# sourceMappingURL=permission.guard.js.map