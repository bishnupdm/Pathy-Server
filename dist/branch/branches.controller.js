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
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, } from "@nestjs/common";
import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { BranchesService } from "./branches.service.js";
import { BranchQueryDto, CreateBranchDto, SetBranchStatusDto, UpdateBranchDto, } from "./dto/branch.dto.js";
let BranchesController = class BranchesController {
    branches;
    constructor(branches) {
        this.branches = branches;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.branches.list(tenant, query);
        return withMeta(rows, meta);
    }
    create(tenant, dto) {
        return this.branches.create(tenant, dto);
    }
    update(tenant, id, dto) {
        return this.branches.update(tenant, id, dto);
    }
    setStatus(tenant, id, dto) {
        return this.branches.setStatus(tenant, id, dto.status);
    }
    findOne(tenant, id) {
        return this.branches.findOne(tenant, id);
    }
};
__decorate([
    RequirePermissions("branch:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, BranchQueryDto]),
    __metadata("design:returntype", Promise)
], BranchesController.prototype, "list", null);
__decorate([
    RequirePermissions("branch:manage"),
    Post(),
    HttpCode(HttpStatus.CREATED),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreateBranchDto]),
    __metadata("design:returntype", void 0)
], BranchesController.prototype, "create", null);
__decorate([
    RequirePermissions("branch:manage"),
    Patch(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateBranchDto]),
    __metadata("design:returntype", void 0)
], BranchesController.prototype, "update", null);
__decorate([
    RequirePermissions("branch:manage"),
    Put(":id/status"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetBranchStatusDto]),
    __metadata("design:returntype", void 0)
], BranchesController.prototype, "setStatus", null);
__decorate([
    RequirePermissions("branch:read"),
    Get(":id"),
    __param(0, CurrentTenant()),
    __param(1, Param("id", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], BranchesController.prototype, "findOne", null);
BranchesController = __decorate([
    Controller({ path: "branches", version: "1" }),
    __metadata("design:paramtypes", [BranchesService])
], BranchesController);
export { BranchesController };
//# sourceMappingURL=branches.controller.js.map