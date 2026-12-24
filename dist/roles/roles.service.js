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
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, In, Repository } from "typeorm";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
import { MembershipRole } from "./entities/membership-role.entity.js";
import { Permission } from "./entities/permission.entity.js";
import { Role } from "./entities/role.entity.js";
import { RolePermission } from "./entities/role-permission.entity.js";
import { isKnownPermission } from "./permission-catalogue.js";
let RolesService = class RolesService {
    roles;
    permissions;
    rolePermissions;
    membershipRoles;
    memberships;
    dataSource;
    constructor(roles, permissions, rolePermissions, membershipRoles, memberships, dataSource) {
        this.roles = roles;
        this.permissions = permissions;
        this.rolePermissions = rolePermissions;
        this.membershipRoles = membershipRoles;
        this.memberships = memberships;
        this.dataSource = dataSource;
    }
    async list(context) {
        const roles = await this.roles.find({
            where: { tenantId: context.tenantId },
            order: { name: "ASC" },
        });
        const grants = await this.grantsByRole(roles.map((role) => role.id));
        return roles.map((role) => this.toView(role, grants.get(role.id) ?? []));
    }
    async findOne(context, roleId) {
        const role = await this.requireRole(context, roleId);
        const grants = await this.grantsByRole([role.id]);
        return this.toView(role, grants.get(role.id) ?? []);
    }
    async create(context, input) {
        const codes = this.validateCodes(input.permissions ?? []);
        return this.dataSource.transaction(async (manager) => {
            const role = await manager.getRepository(Role).save(manager.getRepository(Role).create({
                tenantId: context.tenantId,
                name: input.name,
                description: input.description ?? null,
            }));
            await this.replaceGrants(manager, role.id, codes);
            return this.toView(role, codes);
        });
    }
    async update(context, roleId, changes) {
        const role = await this.requireRole(context, roleId);
        if (changes.name !== undefined)
            role.name = changes.name;
        if (changes.description !== undefined)
            role.description = changes.description;
        await this.roles.save(role);
        const grants = await this.grantsByRole([role.id]);
        return this.toView(role, grants.get(role.id) ?? []);
    }
    async setPermissions(context, roleId, permissions) {
        const role = await this.requireRole(context, roleId);
        const codes = this.validateCodes(permissions);
        this.assertNotRemovingOwnRoleManagement(context, role.id, codes);
        await this.dataSource.transaction(async (manager) => {
            await this.replaceGrants(manager, role.id, codes);
        });
        return this.toView(role, codes);
    }
    async remove(context, roleId) {
        const role = await this.requireRole(context, roleId);
        const assigned = await this.membershipRoles.count({
            where: { roleId: role.id, tenantId: context.tenantId },
        });
        if (assigned > 0) {
            throw new BadRequestException({
                code: ApiErrorCode.CONFLICT,
                message: `Role is still assigned to ${String(assigned)} member(s). Unassign it first.`,
            });
        }
        await this.roles.delete({ id: role.id, tenantId: context.tenantId });
    }
    async namesForMembership(context, membershipId) {
        const rows = await this.membershipRoles
            .createQueryBuilder("membershipRole")
            .innerJoin("roles", "role", "role.id = membershipRole.role_id AND role.tenant_id = membershipRole.tenant_id")
            .where("membershipRole.membership_id = :membershipId", { membershipId })
            .andWhere("membershipRole.tenant_id = :tenantId", { tenantId: context.tenantId })
            .select(["role.id AS id", "role.name AS name"])
            .orderBy("role.name", "ASC")
            .getRawMany();
        return rows;
    }
    async setMembershipRoles(context, membershipId, roleIds) {
        await this.validateMembershipRoles(context, membershipId, roleIds);
        await this.dataSource.transaction(async (manager) => {
            await this.replaceMembershipRoles(manager, context, membershipId, roleIds);
        });
        return { membershipId, roleIds };
    }
    async validateMembershipRoles(context, membershipId, roleIds) {
        const roles = roleIds.length === 0
            ? []
            : await this.roles.find({ where: { id: In(roleIds), tenantId: context.tenantId } });
        if (roles.length !== roleIds.length) {
            throw new NotFoundException({
                code: ApiErrorCode.NOT_FOUND,
                message: "One or more roles were not found.",
            });
        }
        if (membershipId === null)
            return;
        await this.assertNotOwner(context, membershipId);
        this.assertNotRemovingOwnRoleManagement(context, null, await this.codesFor(roleIds), membershipId);
    }
    async replaceMembershipRoles(manager, context, membershipId, roleIds) {
        const repository = manager.getRepository(MembershipRole);
        await repository.delete({ membershipId, tenantId: context.tenantId });
        if (roleIds.length === 0)
            return;
        await repository.save(roleIds.map((roleId) => repository.create({ tenantId: context.tenantId, membershipId, roleId })));
    }
    async assertNotOwner(context, membershipId) {
        const membership = await this.memberships.findOne({
            where: { id: membershipId, tenantId: context.tenantId },
        });
        if (!membership) {
            throw new NotFoundException({
                code: ApiErrorCode.NOT_FOUND,
                message: "Member not found.",
            });
        }
        if (membership.isOwner) {
            throw new BadRequestException({
                code: ApiErrorCode.CONFLICT,
                message: "The account owner's roles cannot be changed. They hold every permission by " +
                    "owning this laboratory account, which is not something a role grants.",
            });
        }
    }
    async catalogue() {
        return this.permissions.find({ order: { code: "ASC" } });
    }
    async requireRole(context, roleId) {
        const role = await this.roles.findOne({ where: { id: roleId, tenantId: context.tenantId } });
        if (!role) {
            throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Role not found." });
        }
        return role;
    }
    validateCodes(codes) {
        const unknown = codes.filter((code) => !isKnownPermission(code));
        if (unknown.length > 0) {
            throw new BadRequestException({
                code: ApiErrorCode.VALIDATION_FAILED,
                message: `Unknown permission code: ${unknown.join(", ")}.`,
            });
        }
        return [...new Set(codes)];
    }
    assertNotRemovingOwnRoleManagement(context, roleId, nextCodes, membershipId) {
        const affectsCaller = membershipId !== undefined
            ? membershipId === context.membershipId
            : roleId !== null && context.permissions.has("role:manage");
        if (!affectsCaller)
            return;
        if (nextCodes.includes("role:manage"))
            return;
        throw new ForbiddenException({
            code: ApiErrorCode.FORBIDDEN,
            message: "This change would remove your own ability to manage roles. " +
                "Grant role:manage to another member first.",
        });
    }
    async codesFor(roleIds) {
        if (roleIds.length === 0)
            return [];
        const grants = await this.grantsByRole(roleIds);
        return [...new Set([...grants.values()].flat())];
    }
    async grantsByRole(roleIds) {
        if (roleIds.length === 0)
            return new Map();
        const rows = await this.rolePermissions
            .createQueryBuilder("rolePermission")
            .innerJoin("permissions", "permission", "permission.id = rolePermission.permission_id")
            .where("rolePermission.role_id IN (:...roleIds)", { roleIds })
            .select(["rolePermission.role_id AS role_id", "permission.code AS code"])
            .getRawMany();
        const byRole = new Map();
        for (const row of rows) {
            byRole.set(row.role_id, [...(byRole.get(row.role_id) ?? []), row.code]);
        }
        return byRole;
    }
    async replaceGrants(manager, roleId, codes) {
        await manager.getRepository(RolePermission).delete({ roleId });
        if (codes.length === 0)
            return;
        const permissions = await manager
            .getRepository(Permission)
            .find({ where: { code: In(codes) } });
        const repository = manager.getRepository(RolePermission);
        await repository.save(permissions.map((permission) => repository.create({ roleId, permissionId: permission.id })));
    }
    toView(role, permissions) {
        return {
            id: role.id,
            name: role.name,
            description: role.description,
            permissions: [...permissions].sort(),
        };
    }
};
RolesService = __decorate([
    Injectable(),
    __param(0, InjectRepository(Role)),
    __param(1, InjectRepository(Permission)),
    __param(2, InjectRepository(RolePermission)),
    __param(3, InjectRepository(MembershipRole)),
    __param(4, InjectRepository(TenantMembership)),
    __metadata("design:paramtypes", [Repository,
        Repository,
        Repository,
        Repository,
        Repository,
        DataSource])
], RolesService);
export { RolesService };
//# sourceMappingURL=roles.service.js.map