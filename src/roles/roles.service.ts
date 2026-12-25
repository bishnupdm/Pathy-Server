import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, In, Repository } from "typeorm";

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
   * **Membership assignment lives in `MembersService` now, as permissions.**
   *
   * `setMembershipRoles`, `validateMembershipRoles` and
   * `replaceMembershipRoles` were removed on 2026-12-25: a laboratory
   * configures each employee's permissions directly
   * (`PUT /members/:membershipId/permissions`, migration
   * `PerMemberPermissions`), and `PermissionService.permissionsFor` no
   * longer reads a role at all. Keeping them would have left three callable
   * methods that write rows nothing resolves — the kind of success that
   * grants nothing.
   *
   * What this service still owns is what a **role is**: creating one,
   * renaming it, and replacing its permission set. Those routes and the
   * `role:*` codes are untouched.
   */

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
