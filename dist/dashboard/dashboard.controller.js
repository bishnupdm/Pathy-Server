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
import { Controller, Get, Query } from "@nestjs/common";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { DashboardService } from "./dashboard.service.js";
import { DashboardQueryDto } from "./dto/dashboard.dto.js";
let DashboardController = class DashboardController {
    dashboard;
    constructor(dashboard) {
        this.dashboard = dashboard;
    }
    summary(tenant, query) {
        return this.dashboard.summary(tenant, query);
    }
    gettingStarted(tenant) {
        return this.dashboard.gettingStarted(tenant);
    }
};
__decorate([
    RequirePermissions("dashboard:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, DashboardQueryDto]),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "summary", null);
__decorate([
    RequirePermissions("tenant:manage"),
    Get("getting-started"),
    __param(0, CurrentTenant()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DashboardController.prototype, "gettingStarted", null);
DashboardController = __decorate([
    Controller({ path: "dashboard", version: "1" }),
    __metadata("design:paramtypes", [DashboardService])
], DashboardController);
export { DashboardController };
//# sourceMappingURL=dashboard.controller.js.map