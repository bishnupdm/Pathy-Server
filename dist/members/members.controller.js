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
import { InviteMemberDto, MemberQueryDto, SetMemberBranchesDto, SetMemberPermissionsDto, SetMemberStatusDto, UpdateMemberDto, } from "./dto/member.dto.js";
import { MembersService } from "./members.service.js";
let MembersController = class MembersController {
    members;
    constructor(members) {
        this.members = members;
    }
    async list(tenant, query) {
        const { rows, meta } = await this.members.list(tenant, query);
        return withMeta(rows, meta);
    }
    findOne(tenant, membershipId) {
        return this.members.findOne(tenant, membershipId);
    }
    invite(tenant, dto) {
        return this.members.invite(tenant, dto);
    }
    update(tenant, membershipId, dto) {
        return this.members.update(tenant, membershipId, dto);
    }
    setStatus(tenant, membershipId, dto) {
        return this.members.setStatus(tenant, membershipId, dto.status);
    }
    setPermissions(tenant, membershipId, dto) {
        return this.members.setPermissions(tenant, membershipId, dto.permissions);
    }
    setBranches(tenant, membershipId, dto) {
        return this.members.setBranches(tenant, membershipId, dto.branchIds);
    }
    resetPassword(tenant, membershipId) {
        return this.members.resetPassword(tenant, membershipId);
    }
};
__decorate([
    RequirePermissions("user:read"),
    Get(),
    __param(0, CurrentTenant()),
    __param(1, Query()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, MemberQueryDto]),
    __metadata("design:returntype", Promise)
], MembersController.prototype, "list", null);
__decorate([
    RequirePermissions("user:read"),
    Get(":membershipId"),
    __param(0, CurrentTenant()),
    __param(1, Param("membershipId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], MembersController.prototype, "findOne", null);
__decorate([
    RequirePermissions("user:manage"),
    Post(),
    HttpCode(HttpStatus.CREATED),
    __param(0, CurrentTenant()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, InviteMemberDto]),
    __metadata("design:returntype", void 0)
], MembersController.prototype, "invite", null);
__decorate([
    RequirePermissions("user:manage"),
    Patch(":membershipId"),
    __param(0, CurrentTenant()),
    __param(1, Param("membershipId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, UpdateMemberDto]),
    __metadata("design:returntype", void 0)
], MembersController.prototype, "update", null);
__decorate([
    RequirePermissions("user:manage"),
    Put(":membershipId/status"),
    __param(0, CurrentTenant()),
    __param(1, Param("membershipId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetMemberStatusDto]),
    __metadata("design:returntype", void 0)
], MembersController.prototype, "setStatus", null);
__decorate([
    RequirePermissions("user:manage"),
    Put(":membershipId/permissions"),
    __param(0, CurrentTenant()),
    __param(1, Param("membershipId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetMemberPermissionsDto]),
    __metadata("design:returntype", void 0)
], MembersController.prototype, "setPermissions", null);
__decorate([
    RequirePermissions("user:manage"),
    Put(":membershipId/branches"),
    __param(0, CurrentTenant()),
    __param(1, Param("membershipId", ParseUUIDPipe)),
    __param(2, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, SetMemberBranchesDto]),
    __metadata("design:returntype", void 0)
], MembersController.prototype, "setBranches", null);
__decorate([
    RequirePermissions("user:manage"),
    Post(":membershipId/reset-password"),
    HttpCode(HttpStatus.OK),
    __param(0, CurrentTenant()),
    __param(1, Param("membershipId", ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], MembersController.prototype, "resetPassword", null);
MembersController = __decorate([
    Controller({ path: "members", version: "1" }),
    __metadata("design:paramtypes", [MembersService])
], MembersController);
export { MembersController };
//# sourceMappingURL=members.controller.js.map