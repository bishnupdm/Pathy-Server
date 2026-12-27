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
import { In, Repository } from "typeorm";
import { BranchMembership } from "../branch/entities/branch-membership.entity.js";
import { Branch } from "../branch/entities/branch.entity.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { PermissionService } from "../roles/permission.service.js";
import { TenantMembership } from "./entities/tenant-membership.entity.js";
let TenantContextService = class TenantContextService {
    memberships;
    branchMemberships;
    branches;
    permissions;
    constructor(memberships, branchMemberships, branches, permissions) {
        this.memberships = memberships;
        this.branchMemberships = branchMemberships;
        this.branches = branches;
        this.permissions = permissions;
    }
    async resolve(membershipId, userId) {
        const membership = await this.memberships.findOne({
            where: { id: membershipId, userId },
            relations: { tenant: true },
        });
        if (!membership)
            return null;
        if (membership.status !== "ACTIVE")
            return null;
        if (membership.tenant.status !== "ACTIVE")
            return null;
        const [branches, permissions] = await Promise.all([
            this.activeBranchGrants(membership.id, membership.tenantId),
            membership.isOwner
                ? Promise.resolve(this.permissions.ownerPermissions())
                : this.permissions.permissionsFor(membership.id, membership.tenantId),
        ]);
        return {
            tenantId: membership.tenantId,
            tenantCode: membership.tenant.code,
            userId: membership.userId,
            membershipId: membership.id,
            authorizedBranchIds: branches,
            permissions,
            isOwner: membership.isOwner,
            reportsIncluded: membership.tenant.reportsIncluded,
        };
    }
    async activeBranchGrants(membershipId, tenantId) {
        const rows = await this.branchMemberships
            .createQueryBuilder("branchGrant")
            .innerJoin("branches", "branch", "branch.id = branchGrant.branch_id AND branch.tenant_id = branchGrant.tenant_id")
            .where("branchGrant.membership_id = :membershipId", { membershipId })
            .andWhere("branchGrant.tenant_id = :tenantId", { tenantId })
            .andWhere("branch.status = :active", { active: "ACTIVE" })
            .select("branchGrant.branch_id", "branch_id")
            .getRawMany();
        return rows.map((row) => row.branch_id);
    }
    async authorizedBranches(context) {
        if (context.authorizedBranchIds.length === 0)
            return [];
        const rows = await this.branches.find({
            where: { tenantId: context.tenantId, id: In([...context.authorizedBranchIds]) },
            order: { name: "ASC" },
        });
        return rows.map((branch) => ({ id: branch.id, name: branch.name, code: branch.code }));
    }
    async selectableTenants(userId) {
        const memberships = await this.memberships.find({
            where: { userId, status: "ACTIVE" },
            relations: { tenant: true },
        });
        return memberships
            .filter((membership) => membership.tenant.status === "ACTIVE")
            .map((membership) => ({
            membershipId: membership.id,
            tenantId: membership.tenantId,
            tenantName: membership.tenant.name,
            tenantCode: membership.tenant.code,
        }));
    }
    async closedLaboratories(userId) {
        const memberships = await this.memberships.find({
            where: { userId, status: "ACTIVE" },
            relations: { tenant: true },
        });
        return memberships
            .filter((membership) => membership.tenant.status !== "ACTIVE")
            .map(({ tenant }) => ({ name: tenant.name, status: tenant.status }));
    }
    async membershipForTenant(userId, tenantId) {
        const membership = await this.memberships.findOne({
            where: { userId, tenantId },
            relations: { tenant: true },
        });
        if (!membership || membership.status !== "ACTIVE" || membership.tenant.status !== "ACTIVE") {
            throw new ForbiddenException({
                code: ApiErrorCode.FORBIDDEN,
                message: "You do not have access to that laboratory.",
            });
        }
        return membership;
    }
    async soleMembership(userId) {
        const selectable = await this.selectableTenants(userId);
        return selectable.length === 1 ? (selectable[0] ?? null) : null;
    }
};
TenantContextService = __decorate([
    Injectable(),
    __param(0, InjectRepository(TenantMembership)),
    __param(1, InjectRepository(BranchMembership)),
    __param(2, InjectRepository(Branch)),
    __metadata("design:paramtypes", [Repository,
        Repository,
        Repository,
        PermissionService])
], TenantContextService);
export { TenantContextService };
//# sourceMappingURL=tenant-context.service.js.map