import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, In, Repository } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { MembershipRole } from "./entities/membership-role.entity.js";
import { Permission } from "./entities/permission.entity.js";
import { Role } from "./entities/role.entity.js";
import { RolePermission } from "./entities/role-permission.entity.js";
import { isKnownPermission } from "./permission-catalogue.js";

export interface RoleView {
  id: string;
  name: string;
  description: string | null;
  permissions: string[];
}

/** A role, named, with no permission list — what `/auth/me` shows the caller. */
export interface RoleNameView {
  readonly id: string;
  readonly name: string;
}

@Injectable()
export class RolesService {
  constructor(
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    @InjectRepository(Permission) private readonly permissions: Repository<Permission>,
    @InjectRepository(RolePermission)
    private readonly rolePermissions: Repository<RolePermission>,
    @InjectRepository(MembershipRole)
    private readonly membershipRoles: Repository<MembershipRole>,
    @InjectRepository(TenantMembership)
    private readonly memberships: Repository<TenantMembership>,
    private readonly dataSource: DataSource,
  ) {}

  async list(context: TenantContext): Promise<RoleView[]> {
    const roles = await this.roles.find({
      where: { tenantId: context.tenantId },
      order: { name: "ASC" },
    });

    const grants = await this.grantsByRole(roles.map((role) => role.id));

    return roles.map((role) => this.toView(role, grants.get(role.id) ?? []));
  }

  async findOne(context: TenantContext, roleId: string): Promise<RoleView> {
    const role = await this.requireRole(context, roleId);
    const grants = await this.grantsByRole([role.id]);

    return this.toView(role, grants.get(role.id) ?? []);
  }

  async create(
    context: TenantContext,
    input: { name: string; description?: string; permissions?: string[] },
  ): Promise<RoleView> {
    const codes = this.validateCodes(input.permissions ?? []);

    return this.dataSource.transaction(async (manager) => {
      const role = await manager.getRepository(Role).save(
        manager.getRepository(Role).create({
          // Never from input: the role belongs to the caller's laboratory,
          // whatever the request body says.
          tenantId: context.tenantId,
          name: input.name,
          description: input.description ?? null,
        }),
      );

      await this.replaceGrants(manager, role.id, codes);
      return this.toView(role, codes);
    });
  }

  async update(
    context: TenantContext,
    roleId: string,
    changes: { name?: string; description?: string },
  ): Promise<RoleView> {
    const role = await this.requireRole(context, roleId);

    if (changes.name !== undefined) role.name = changes.name;
    if (changes.description !== undefined) role.description = changes.description;
    await this.roles.save(role);

    const grants = await this.grantsByRole([role.id]);
    return this.toView(role, grants.get(role.id) ?? []);
  }

  /**
   * Replace a role's permissions wholesale.
   *
   * A full replacement rather than add/remove deltas: two administrators
   * editing the same role concurrently end with one of their intended sets,
   * not an unintended merge of both.
   */
  async setPermissions(
    context: TenantContext,
    roleId: string,
    permissions: string[],
  ): Promise<RoleView> {
    const role = await this.requireRole(context, roleId);
    const codes = this.validateCodes(permissions);

    this.assertNotRemovingOwnRoleManagement(context, role.id, codes);

    await this.dataSource.transaction(async (manager) => {
      await this.replaceGrants(manager, role.id, codes);
    });

    return this.toView(role, codes);
  }

  async remove(context: TenantContext, roleId: string): Promise<void> {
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

    // role_permissions cascades from roles (Phase 2 migration).
    await this.roles.delete({ id: role.id, tenantId: context.tenantId });
  }

  /**
   * This membership's role names — what `GET /auth/me` shows the signed-in
   * caller about their own access.
   *
   * Deliberately narrower than `MembersService`'s view of a member: no
   * permission list, no email, no branches — those already travel on
   * `/auth/me` by their own names (`permissions`, `branches`), and a role's
   * permission set is `role:read`-gated for a reason that has nothing to do
   * with a caller reading their own role's **name**. No permission code
   * guards this method, matching `/auth/me` itself: the resource is the
   * caller's own membership, the same carve-out that lets anyone read their
   * own session without `user:read` or `role:read`.
   *
   * Takes `membershipId` rather than reading it off `context`, because
   * `TenantContext.membershipId` is nullable (the worker and the public
   * report-delivery link use `systemContext`, which holds none) — the
   * caller resolves which membership, this just answers for it, scoped to
   * `context.tenantId` on both legs of the join so a row from another
   * tenant could not contribute even if one were somehow referenced.
   */
  async namesForMembership(context: TenantContext, membershipId: string): Promise<RoleNameView[]> {
    const rows: { id: string; name: string }[] = await this.membershipRoles
      .createQueryBuilder("membershipRole")
      .innerJoin(
        "roles",
        "role",
        "role.id = membershipRole.role_id AND role.tenant_id = membershipRole.tenant_id",
      )
      .where("membershipRole.membership_id = :membershipId", { membershipId })
      .andWhere("membershipRole.tenant_id = :tenantId", { tenantId: context.tenantId })
      .select(["role.id AS id", "role.name AS name"])
      .orderBy("role.name", "ASC")
      .getRawMany();

    return rows;
  }

  /**
   * Replace the roles held by one membership.
   *
   * Both the membership and every role are matched within the caller's
   * tenant, so this cannot grant one laboratory's role to another's member —
   * and the composite foreign keys from Phase 2 would refuse the write even
   * if this check were removed.
   */
  async setMembershipRoles(
    context: TenantContext,
    membershipId: string,
    roleIds: string[],
  ): Promise<{ membershipId: string; roleIds: string[] }> {
    await this.validateMembershipRoles(context, membershipId, roleIds);

    await this.dataSource.transaction(async (manager) => {
      await this.replaceMembershipRoles(manager, context, membershipId, roleIds);
    });

    return { membershipId, roleIds };
  }

  /**
   * The checks `setMembershipRoles` makes before it writes anything.
   *
   * Separated so that inviting a member can assign roles inside the same
   * transaction that creates the membership, without a second copy of these
   * rules.
   *
   * `membershipId` is null when the membership does not exist yet. The
   * lockout guard is then skipped rather than evaluated against nothing: a
   * membership being created cannot be the caller's own, so there is no way
   * for an invitation to strip the inviter's role management.
   */
  async validateMembershipRoles(
    context: TenantContext,
    membershipId: string | null,
    roleIds: string[],
  ): Promise<void> {
    /**
     * An empty list is not a query.
     *
     * It used to be one, against the sentinel id `""` — which PostgreSQL
     * refuses to cast to `uuid`, so clearing a member's roles and inviting
     * somebody with none both answered **500**. There is nothing to look
     * up: no role ids means no roles to find, and "every id resolved" is
     * trivially true.
     */
    const roles =
      roleIds.length === 0
        ? []
        : await this.roles.find({ where: { id: In(roleIds), tenantId: context.tenantId } });

    if (roles.length !== roleIds.length) {
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "One or more roles were not found.",
      });
    }

    if (membershipId === null) return;

    await this.assertNotOwner(context, membershipId);

    this.assertNotRemovingOwnRoleManagement(
      context,
      null,
      await this.codesFor(roleIds),
      membershipId,
    );
  }

  /**
   * Replace a membership's roles on a transaction already in progress.
   *
   * Call `validateMembershipRoles` first — this writes without checking, so
   * that the caller decides where the validation sits relative to its own
   * work.
   */
  async replaceMembershipRoles(
    manager: EntityManager,
    context: TenantContext,
    membershipId: string,
    roleIds: string[],
  ): Promise<void> {
    const repository = manager.getRepository(MembershipRole);
    await repository.delete({ membershipId, tenantId: context.tenantId });

    if (roleIds.length === 0) return;

    await repository.save(
      roleIds.map((roleId) =>
        repository.create({ tenantId: context.tenantId, membershipId, roleId }),
      ),
    );
  }

  /**
   * The account owner's roles are not editable.
   *
   * Their authority comes from `tenant_memberships.is_owner` rather than
   * from any grant, so a role change here could not reduce it — but it would
   * make a screen that offers an edit which changes nothing, and it would
   * let an administrator strip the owner of the `Account owner` label the
   * members list reads. Both are refused, in the one place every assignment
   * passes through: `setMembershipRoles` and the invitation path share this
   * validation.
   *
   * Read through the plain repository with the tenant in the predicate — a
   * membership from another laboratory simply does not match, and is
   * reported as not found rather than as forbidden (`AGENTS.md`).
   */
  private async assertNotOwner(context: TenantContext, membershipId: string): Promise<void> {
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
        message:
          "The account owner's roles cannot be changed. They hold every permission by " +
          "owning this laboratory account, which is not something a role grants.",
      });
    }
  }

  async catalogue(): Promise<Permission[]> {
    return this.permissions.find({ order: { code: "ASC" } });
  }

  // ---------------------------------------------------------------- helpers

  private async requireRole(context: TenantContext, roleId: string): Promise<Role> {
    const role = await this.roles.findOne({ where: { id: roleId, tenantId: context.tenantId } });

    // Another tenant's role is "not found", never "forbidden" — a 403 would
    // confirm it exists.
    if (!role) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Role not found." });
    }
    return role;
  }

  private validateCodes(codes: string[]): string[] {
    const unknown = codes.filter((code) => !isKnownPermission(code));
    if (unknown.length > 0) {
      throw new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: `Unknown permission code: ${unknown.join(", ")}.`,
      });
    }
    return [...new Set(codes)];
  }

  /**
   * Stop an administrator removing their own ability to manage roles.
   *
   * Without this a laboratory can lock itself out entirely: the last holder
   * of `role:manage` edits their own role, drops the permission, and no-one
   * can grant it back. Recovering needs database access.
   */
  private assertNotRemovingOwnRoleManagement(
    context: TenantContext,
    roleId: string | null,
    nextCodes: string[],
    membershipId?: string,
  ): void {
    const affectsCaller =
      membershipId !== undefined
        ? membershipId === context.membershipId
        : roleId !== null && context.permissions.has("role:manage");

    if (!affectsCaller) return;
    if (nextCodes.includes("role:manage")) return;

    throw new ForbiddenException({
      code: ApiErrorCode.FORBIDDEN,
      message:
        "This change would remove your own ability to manage roles. " +
        "Grant role:manage to another member first.",
    });
  }

  private async codesFor(roleIds: string[]): Promise<string[]> {
    if (roleIds.length === 0) return [];
    const grants = await this.grantsByRole(roleIds);
    return [...new Set([...grants.values()].flat())];
  }

  private async grantsByRole(roleIds: string[]): Promise<Map<string, string[]>> {
    if (roleIds.length === 0) return new Map();

    const rows: { role_id: string; code: string }[] = await this.rolePermissions
      .createQueryBuilder("rolePermission")
      .innerJoin("permissions", "permission", "permission.id = rolePermission.permission_id")
      .where("rolePermission.role_id IN (:...roleIds)", { roleIds })
      .select(["rolePermission.role_id AS role_id", "permission.code AS code"])
      .getRawMany();

    const byRole = new Map<string, string[]>();
    for (const row of rows) {
      byRole.set(row.role_id, [...(byRole.get(row.role_id) ?? []), row.code]);
    }
    return byRole;
  }

  private async replaceGrants(
    manager: { getRepository: typeof DataSource.prototype.getRepository },
    roleId: string,
    codes: string[],
  ): Promise<void> {
    await manager.getRepository(RolePermission).delete({ roleId });
    if (codes.length === 0) return;

    const permissions = await manager
      .getRepository(Permission)
      .find({ where: { code: In(codes) } });
    const repository = manager.getRepository(RolePermission);

    await repository.save(
      permissions.map((permission) => repository.create({ roleId, permissionId: permission.id })),
    );
  }

  private toView(role: Role, permissions: string[]): RoleView {
    return {
      id: role.id,
      name: role.name,
      description: role.description,
      permissions: [...permissions].sort(),
    };
  }
}
