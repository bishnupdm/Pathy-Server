var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApiErrorCode } from "../http/api-error-code.js";
import { FeaturesService } from "./features.service.js";
import { REQUIRED_FEATURE_KEY } from "./require-feature.decorator.js";
let FeatureGuard = class FeatureGuard {
    reflector;
    features;
    constructor(reflector, features) {
        this.reflector = reflector;
        this.features = features;
    }
    canActivate(context) {
        const required = this.reflector.getAllAndOverride(REQUIRED_FEATURE_KEY, [context.getHandler(), context.getClass()]);
        if (!required)
            return true;
        const { tenantContext } = context.switchToHttp().getRequest();
        if (this.features.isEnabled(required, tenantContext))
            return true;
        throw new HttpException({
            code: ApiErrorCode.FEATURE_NOT_ENABLED,
            message: this.features.reasonFor(required, tenantContext) ?? "This feature is not enabled.",
        }, HttpStatus.PAYMENT_REQUIRED);
    }
};
FeatureGuard = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [Reflector,
        FeaturesService])
], FeatureGuard);
export { FeatureGuard };
//# sourceMappingURL=feature.guard.js.map