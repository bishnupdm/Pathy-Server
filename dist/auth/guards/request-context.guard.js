var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { Injectable } from "@nestjs/common";
import { FeatureGuard } from "../../common/features/feature.guard.js";
import { PermissionGuard } from "../../roles/guards/permission.guard.js";
import { TenantContextGuard } from "../../tenant/guards/tenant-context.guard.js";
import { JwtAuthGuard } from "./jwt-auth.guard.js";
let RequestContextGuard = class RequestContextGuard {
    authentication;
    tenancy;
    permissions;
    features;
    constructor(authentication, tenancy, permissions, features) {
        this.authentication = authentication;
        this.tenancy = tenancy;
        this.permissions = permissions;
        this.features = features;
    }
    async canActivate(context) {
        return ((await this.authentication.canActivate(context)) &&
            this.tenancy.canActivate(context) &&
            this.permissions.canActivate(context) &&
            this.features.canActivate(context));
    }
};
RequestContextGuard = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [JwtAuthGuard,
        TenantContextGuard,
        PermissionGuard,
        FeatureGuard])
], RequestContextGuard);
export { RequestContextGuard };
//# sourceMappingURL=request-context.guard.js.map