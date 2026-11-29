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
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, } from "@nestjs/common";
import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { VisitsService } from "./visits.service.js";
import { CreateVisitDto, SetVisitStatusDto, UpdateVisitDto, VisitQueryDto, } from "./dto/visit.dto.js";
let VisitsController = class VisitsController {
    visits;
    constructor(visits) {
        this.visits = visits;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.visits.list(tenant, query);
        return withMeta(rows, meta);
    }
    findOne(tenant, id) {
        return this.visits.findOne(tenant, id);
    }
    create(tenant, dto) {
        return this.visits.create(tenant, dto);
    }
    update(tenant, id, dto) {
        return this.visits.update(tenant, id, dto);
    }
    setStatus(tenant, id, dto) {
        return this.visits.setStatus(tenant, id, dto.status);
    }
};
__decorate([
    RequirePermissions("visit:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, VisitQueryDto]),
    __metadata("design:returntype", Promise)
], VisitsController.prototype, "list", null);
__decorate([
    RequirePermissions("visit:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], VisitsController.prototype, "findOne", null);
__decorate([
    RequirePermissions("visit:create"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreateVisitDto]),
    __metadata("design:returntype", void 0)
], VisitsController.prototype, "create", null);
__decorate([
    RequirePermissions("visit:update"),
    Patch(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateVisitDto]),
    __metadata("design:returntype", void 0)
], VisitsController.prototype, "update", null);
__decorate([
    RequirePermissions("visit:update"),
    Put(":id/status"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetVisitStatusDto]),
    __metadata("design:returntype", void 0)
], VisitsController.prototype, "setStatus", null);
VisitsController = __decorate([
    Controller({ path: "visits", version: "1" }),
    __metadata("design:paramtypes", [VisitsService])
], VisitsController);
export { VisitsController };
//# sourceMappingURL=visits.controller.js.map