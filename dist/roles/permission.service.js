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
import { ForbiddenException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { MembershipRole } from "./entities/membership-role.entity.js";
import { PERMISSION_CODES } from "./permission-catalogue.js";
let PermissionService = class PermissionService {
    membershipRoles;
    constructor(membershipRoles) {
        this.membershipRoles = membershipRoles;
    }
    async permissionsFor(membershipId, tenantId) {
        const rows = await this.membershipRoles
            .createQueryBuilder("membershipRole")
            .innerJoin("role_permissions", "rolePermission", "rolePermission.role_id = membershipRole.role_id")
            .innerJoin("permissions", "permission", "permission.id = rolePermission.permission_id")
            .where("membershipRole.membership_id = :membershipId", { membershipId })
            .andWhere("membershipRole.tenant_id = :tenantId", { tenantId })
            .select("permission.code", "code")
            .distinct(true)
            .getRawMany();
        return new Set(rows.map((row) => row.code));
    }
    ownerPermissions() {
        return new Set(PERMISSION_CODES);
    }
    has(context, ...required) {
        return required.every((code) => context.permissions.has(code));
    }
    assert(context, ...required) {
        const missing = required.filter((code) => !context.permissions.has(code));
        if (missing.length > 0) {
            throw new ForbiddenException({
                code: ApiErrorCode.FORBIDDEN,
                message: `Missing required permission: ${missing.join(", ")}.`,
            });
        }
    }
    assertInBranch(context, branchId, ...required) {
        if (!context.authorizedBranchIds.includes(branchId)) {
            throw new ForbiddenException({
                code: ApiErrorCode.FORBIDDEN,
                message: "You are not authorised to act in that branch.",
            });
        }
        this.assert(context, ...required);
    }
};
PermissionService = __decorate([
    Injectable(),
    __param(0, InjectRepository(MembershipRole)),
    __metadata("design:paramtypes", [Repository])
], PermissionService);
export { PermissionService };
//# sourceMappingURL=permission.service.js.map