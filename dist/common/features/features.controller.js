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
import { Controller, Get } from "@nestjs/common";
import { CurrentTenant, TenantOptional } from "../../tenant/decorators/tenant.decorators.js";
import { FeaturesService } from "./features.service.js";
let FeaturesController = class FeaturesController {
    features;
    constructor(features) {
        this.features = features;
    }
    list(tenant) {
        return { features: this.features.describe(tenant) };
    }
};
__decorate([
    TenantOptional(),
    Get(),
    __param(0, CurrentTenant()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Object)
], FeaturesController.prototype, "list", null);
FeaturesController = __decorate([
    Controller({ path: "capabilities", version: "1" }),
    __metadata("design:paramtypes", [FeaturesService])
], FeaturesController);
export { FeaturesController };
//# sourceMappingURL=features.controller.js.map