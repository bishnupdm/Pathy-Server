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
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, In, Not, Repository } from "typeorm";
import { PasswordService } from "../auth/password.service.js";
import { BranchMembership } from "../branch/entities/branch-membership.entity.js";
import { Branch } from "../branch/entities/branch.entity.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import { MembershipRole } from "../roles/entities/membership-role.entity.js";
import { RolesService } from "../roles/roles.service.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import { User } from "../users/entities/user.entity.js";
import { generateTemporaryPassword } from "./temporary-password.js";
let MembersService = class MembersService {
    factory;
    rolesService;
    passwords;
    dataSource;
    users;
    allMemberships;
    constructor(factory, rolesService, passwords, dataSource, users, allMemberships) {
        this.factory = factory;
        this.rolesService = rolesService;
        this.passwords = passwords;
        this.dataSource = dataSource;
        this.users = users;
        this.allMemberships = allMemberships;
    }
    async list(context, query) {
        const { page, pageSize, skip, take } = paginationOf(query);
        const builder = this.memberships(context)
            .createQueryBuilder("membership")
            .innerJoinAndSelect("membership.user", "user");
        const status = query.status ?? "ACTIVE";
        if (status !== "ALL")
            builder.andWhere("membership.status = :status", { status });
        if (query.search !== undefined && query.search !== "") {
            builder.andWhere("(user.name ILIKE :search OR user.email ILIKE :search)", {
                search: `%${query.search}%`,
            });
        }
        if (query.branchId !== undefined) {
            builder.andWhere("EXISTS (SELECT 1 FROM branch_memberships grant_check " +
                "WHERE grant_check.membership_id = membership.id " +
                "AND grant_check.tenant_id = membership.tenant_id " +
                "AND grant_check.branch_id = :branchId)", { branchId: query.branchId });
        }
        const [memberships, total] = await builder
            .orderBy("user.name", "ASC")
            .addOrderBy("user.email", "ASC")
            .skip(skip)
            .take(take)
            .getManyAndCount();
        const rows = await this.decorate(context, memberships);
        return { rows, meta: paginatedMeta(page, pageSize, total) };
    }
    async findOne(context, membershipId) {
        const membership = await this.memberships(context).findByIdOrFail(membershipId, {
            relations: { user: true },
        });
        const [view] = await this.decorate(context, [membership]);
        if (!view) {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "Member could not be read back.",
            });
        }
        return view;
    }
    async invite(context, input) {
        const roleIds = input.roleIds ?? [];
        const branchIds = input.branchIds ?? [];
        await this.rolesService.validateMembershipRoles(context, null, roleIds);
        await this.assertBranchesOwned(context, branchIds);
        const knownAlready = await this.users.exists({ where: { email: input.email } });
        const temporaryPassword = knownAlready ? null : generateTemporaryPassword();
        const passwordHash = temporaryPassword === null ? null : await this.passwords.hash(temporaryPassword);
        return this.dataSource.transaction(async (manager) => {
            const users = manager.getRepository(User);
            const existing = await users.findOne({ where: { email: input.email } });
            let userId;
            if (existing) {
                const already = await manager.getRepository(TenantMembership).exists({
                    where: { tenantId: context.tenantId, userId: existing.id },
                });
                if (already) {
                    throw new ConflictException({
                        code: ApiErrorCode.CONFLICT,
                        message: "That person is already a member of this laboratory.",
                    });
                }
                userId = existing.id;
            }
            else {
                if (passwordHash === null) {
                    throw new ConflictException({
                        code: ApiErrorCode.CONFLICT,
                        message: "That account changed while the invitation was being prepared. Try again.",
                    });
                }
                const user = users.create({
                    email: input.email,
                    name: input.name,
                    phone: input.phone ?? null,
                    passwordHash,
                    status: "ACTIVE",
                });
                await users.save(user);
                userId = user.id;
            }
            const membership = await this.factory
                .inTransaction(TenantMembership, context, manager)
                .save({ userId, status: "ACTIVE" });
            await this.rolesService.replaceMembershipRoles(manager, context, membership.id, roleIds);
            await this.replaceBranchGrants(manager, context, membership.id, branchIds);
            return {
                member: await this.viewOf(context, manager, membership.id),
                temporaryPassword: existing ? null : temporaryPassword,
                existingAccount: existing !== null,
            };
        });
    }
    async update(context, membershipId, changes) {
        const membership = await this.memberships(context).findByIdOrFail(membershipId, {
            relations: { user: true },
        });
        await this.assertSoleTenant(context, membership.userId, "change this person's details", "Ask them to have it changed by a laboratory they belong to only once.");
        const user = membership.user;
        if (changes.name !== undefined)
            user.name = changes.name;
        if (changes.phone !== undefined)
            user.phone = changes.phone === "" ? null : changes.phone;
        await this.users.save(user);
        return this.findOne(context, membershipId);
    }
    async setStatus(context, membershipId, status) {
        const membership = await this.memberships(context).findByIdOrFail(membershipId);
        if (membership.id === context.membershipId) {
            throw new BadRequestException({
                code: ApiErrorCode.CONFLICT,
                message: "You cannot change your own access. Ask another administrator to do it, " +
                    "so that a mistake never locks the person making it out.",
            });
        }
        if (membership.isOwner) {
            throw new BadRequestException({
                code: ApiErrorCode.CONFLICT,
                message: "The account owner's access cannot be changed. They own this laboratory account, " +
                    "so withdrawing it would leave nobody able to restore anyone else's.",
            });
        }
        await this.memberships(context).update({ id: membership.id }, { status });
        return this.findOne(context, membershipId);
    }
    async setBranches(context, membershipId, branchIds) {
        const membership = await this.memberships(context).findByIdOrFail(membershipId);
        await this.assertBranchesOwned(context, branchIds);
        await this.dataSource.transaction(async (manager) => {
            await this.replaceBranchGrants(manager, context, membership.id, branchIds);
        });
        return this.findOne(context, membershipId);
    }
    async resetPassword(context, membershipId) {
        const membership = await this.memberships(context).findByIdOrFail(membershipId);
        await this.assertSoleTenant(context, membership.userId, "reset this person's password", "It is the same sign-in they use elsewhere, so resetting it here would " +
            "take over their access to another laboratory.");
        const temporaryPassword = generateTemporaryPassword();
        const passwordHash = await this.passwords.hash(temporaryPassword);
        await this.users.update({ id: membership.userId }, { passwordHash });
        return { membershipId, temporaryPassword };
    }
    memberships(context) {
        return this.factory.for(TenantMembership, context);
    }
    async assertBranchesOwned(context, branchIds) {
        if (branchIds.length === 0)
            return;
        const branches = this.factory.for(Branch, context);
        const found = await branches.count({ where: { id: In(branchIds) } });
        if (found !== branchIds.length) {
            throw new NotFoundException({
                code: ApiErrorCode.NOT_FOUND,
                message: "One or more branches were not found.",
            });
        }
    }
    async replaceBranchGrants(manager, context, membershipId, branchIds) {
        const repository = manager.getRepository(BranchMembership);
        await repository.delete({ membershipId, tenantId: context.tenantId });
        if (branchIds.length === 0)
            return;
        await repository.save(branchIds.map((branchId) => repository.create({ tenantId: context.tenantId, membershipId, branchId })));
    }
    async assertSoleTenant(context, userId, action, remedy) {
        const elsewhere = await this.allMemberships.exists({
            where: { userId, tenantId: Not(context.tenantId), status: "ACTIVE" },
        });
        if (!elsewhere)
            return;
        throw new ForbiddenException({
            code: ApiErrorCode.FORBIDDEN,
            message: `This person also works for another laboratory, so you cannot ${action}. ${remedy}`,
        });
    }
    async viewOf(context, manager, membershipId) {
        const membership = await this.factory
            .inTransaction(TenantMembership, context, manager)
            .findByIdOrFail(membershipId, { relations: { user: true } });
        const [view] = await this.decorate(context, [membership], manager);
        if (!view) {
            throw new ConflictException({
                code: ApiErrorCode.CONFLICT,
                message: "Member could not be read back.",
            });
        }
        return view;
    }
    async decorate(context, memberships, manager) {
        if (memberships.length === 0)
            return [];
        const ids = memberships.map((membership) => membership.id);
        const assignments = manager
            ? this.factory.inTransaction(MembershipRole, context, manager)
            : this.factory.for(MembershipRole, context);
        const grants = manager
            ? this.factory.inTransaction(BranchMembership, context, manager)
            : this.factory.for(BranchMembership, context);
        const [roleRows, branchRows] = (await Promise.all([
            assignments
                .createQueryBuilder("assignment")
                .innerJoin("roles", "role", "role.id = assignment.role_id AND role.tenant_id = assignment.tenant_id")
                .andWhere("assignment.membershipId IN (:...ids)", { ids })
                .select(["assignment.membership_id AS membership_id", "role.id AS id", "role.name AS name"])
                .orderBy("role.name", "ASC")
                .getRawMany(),
            grants
                .createQueryBuilder("branchGrant")
                .innerJoin("branches", "branch", "branch.id = branchGrant.branch_id AND branch.tenant_id = branchGrant.tenant_id")
                .andWhere("branchGrant.membershipId IN (:...ids)", { ids })
                .select([
                "branchGrant.membership_id AS membership_id",
                "branch.id AS id",
                "branch.name AS name",
                "branch.code AS code",
            ])
                .orderBy("branch.name", "ASC")
                .getRawMany(),
        ]));
        const rolesBy = new Map();
        for (const row of roleRows) {
            rolesBy.set(row.membership_id, [
                ...(rolesBy.get(row.membership_id) ?? []),
                { id: row.id, name: row.name },
            ]);
        }
        const branchesBy = new Map();
        for (const row of branchRows) {
            branchesBy.set(row.membership_id, [
                ...(branchesBy.get(row.membership_id) ?? []),
                { id: row.id, name: row.name, code: row.code },
            ]);
        }
        return memberships.map((membership) => ({
            membershipId: membership.id,
            userId: membership.userId,
            email: membership.user.email,
            name: membership.user.name,
            phone: membership.user.phone,
            status: membership.status,
            accountStatus: membership.user.status,
            isOwner: membership.isOwner,
            roles: rolesBy.get(membership.id) ?? [],
            branches: branchesBy.get(membership.id) ?? [],
            createdAt: membership.createdAt.toISOString(),
        }));
    }
};
MembersService = __decorate([
    Injectable(),
    __param(4, InjectRepository(User)),
    __param(5, InjectRepository(TenantMembership)),
    __metadata("design:paramtypes", [TenantRepositoryFactory,
        RolesService,
        PasswordService,
        DataSource,
        Repository,
        Repository])
], MembersService);
export { MembersService };
//# sourceMappingURL=members.service.js.map