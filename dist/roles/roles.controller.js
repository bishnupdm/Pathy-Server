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
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, } from "@nestjs/common";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import { RequirePermissions } from "./decorators/require-permissions.decorator.js";
import { CreateRoleDto, SetMembershipRolesDto, SetRolePermissionsDto, UpdateRoleDto, } from "./dto/role.dto.js";
import { RolesService } from "./roles.service.js";
let RolesController = class RolesController {
    rolesService;
    constructor(rolesService) {
        this.rolesService = rolesService;
    }
    list(tenant) {
        return this.rolesService.list(tenant);
    }
    findOne(tenant, roleId) {
        return this.rolesService.findOne(tenant, roleId);
    }
    create(tenant, dto) {
        return this.rolesService.create(tenant, dto);
    }
    update(tenant, roleId, dto) {
        return this.rolesService.update(tenant, roleId, dto);
    }
    setPermissions(tenant, roleId, dto) {
        return this.rolesService.setPermissions(tenant, roleId, dto.permissions);
    }
    async remove(tenant, roleId) {
        await this.rolesService.remove(tenant, roleId);
        return { deleted: true };
    }
    setMembershipRoles(tenant, membershipId, dto) {
        return this.rolesService.setMembershipRoles(tenant, membershipId, dto.roleIds);
    }
};
__decorate([
    RequirePermissions("role:read"),
    Get(),
    __param(0, CurrentTenant()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], RolesController.prototype, "list", null);
__decorate([
    RequirePermissions("role:read"),
    Get(":roleId"),
    __param(0, CurrentTenant()),
    __param(1, Param("roleId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], RolesController.prototype, "findOne", null);
__decorate([
    RequirePermissions("role:manage"),
    Post(),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, CreateRoleDto]),
    __metadata("design:returntype", void 0)
], RolesController.prototype, "create", null);
__decorate([
    RequirePermissions("role:manage"),
    Patch(":roleId"),
    __param(0, CurrentTenant()),
    __param(1, Param("roleId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateRoleDto]),
    __metadata("design:returntype", void 0)
], RolesController.prototype, "update", null);
__decorate([
    RequirePermissions("role:manage"),
    Put(":roleId/permissions"),
    __param(0, CurrentTenant()),
    __param(1, Param("roleId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetRolePermissionsDto]),
    __metadata("design:returntype", void 0)
], RolesController.prototype, "setPermissions", null);
__decorate([
    RequirePermissions("role:manage"),
    Delete(":roleId"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("roleId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], RolesController.prototype, "remove", null);
__decorate([
    RequirePermissions("user:manage"),
    Put("/memberships/:membershipId"),
    __param(0, CurrentTenant()),
    __param(1, Param("membershipId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetMembershipRolesDto]),
    __metadata("design:returntype", void 0)
], RolesController.prototype, "setMembershipRoles", null);
RolesController = __decorate([
    Controller({ path: "roles", version: "1" }),
    __metadata("design:paramtypes", [RolesService])
], RolesController);
export { RolesController };
//# sourceMappingURL=roles.controller.js.map