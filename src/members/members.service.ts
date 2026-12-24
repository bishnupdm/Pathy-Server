import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, In, Not, Repository } from "typeorm";
import type { EntityManager } from "typeorm";

import { PasswordService } from "../auth/password.service.js";
import { BranchMembership } from "../branch/entities/branch-membership.entity.js";
import { Branch } from "../branch/entities/branch.entity.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import type { AccountStatus } from "../database/entities/status.js";
import { MembershipRole } from "../roles/entities/membership-role.entity.js";
import { RolesService } from "../roles/roles.service.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { User } from "../users/entities/user.entity.js";

import type { MemberQueryDto } from "./dto/member.dto.js";
import type {
  MemberBranchView,
  MemberCredentialView,
  MemberRoleView,
  MemberView,
} from "./member.view.js";
import { generateTemporaryPassword } from "./temporary-password.js";

/**
 * Member administration — who works in this laboratory, and what they may do.
 *
 * ## Memberships, not users
 *
 * Every route here addresses a `tenant_memberships` row. That is deliberate:
 * `users` is a **global** table of login identities, shared across every
 * laboratory on the platform (docs/MULTI_TENANCY.md §13), so a `/users`
 * listing would either leak other laboratories' staff or quietly mean
 * something other than its name. A membership is the tenant-owned record,
 * and it is the thing an administrator actually grants and revokes.
 *
 * ## Where the tenant boundary sits
 *
 * Memberships, role assignments and branch grants are read and written
 * through `TenantScopedRepository`. The `users` row behind a membership is
 * reached through a plain repository, because a global table has no tenant
 * column to scope by — so every such read is reached **via** a membership
 * this tenant owns, never by querying `users` on caller-supplied criteria.
 * The one exception is the email lookup an invitation performs, which is a
 * uniqueness check against a global unique index.
 *
 * ## Two things a tenant administrator deliberately cannot do
 *
 * Change a person's name, or reset their password, when that person also
 * holds an active membership in **another** laboratory. Both would be writes
 * to a shared identity, reaching outside the tenant this administrator is
 * entitled to act in — and a password reset in particular would be a
 * credential takeover of another laboratory's staff member. Both are refused
 * with a message saying so. For the single-tenant case, which is every
 * member today, neither restriction is reachable.
 */
@Injectable()
export class MembersService {
  constructor(
    private readonly factory: TenantRepositoryFactory,
    private readonly rolesService: RolesService,
    private readonly passwords: PasswordService,
    private readonly dataSource: DataSource,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(TenantMembership)
    private readonly allMemberships: Repository<TenantMembership>,
  ) {}

  async list(context: TenantContext, query: MemberQueryDto): Promise<Paginated<MemberView>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    // `createQueryBuilder` has already applied the tenant predicate through
    // `.where(...)`, so everything after it must use `andWhere` — a second
    // `.where` would replace the scope rather than add to it.
    const builder = this.memberships(context)
      .createQueryBuilder("membership")
      .innerJoinAndSelect("membership.user", "user");

    const status = query.status ?? "ACTIVE";
    if (status !== "ALL") builder.andWhere("membership.status = :status", { status });

    if (query.search !== undefined && query.search !== "") {
      builder.andWhere("(user.name ILIKE :search OR user.email ILIKE :search)", {
        search: `%${query.search}%`,
      });
    }

    if (query.branchId !== undefined) {
      // An EXISTS rather than a join, so a member with two branch grants
      // still counts once and the page size means what it says.
      builder.andWhere(
        "EXISTS (SELECT 1 FROM branch_memberships grant_check " +
          "WHERE grant_check.membership_id = membership.id " +
          "AND grant_check.tenant_id = membership.tenant_id " +
          "AND grant_check.branch_id = :branchId)",
        { branchId: query.branchId },
      );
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

  async findOne(context: TenantContext, membershipId: string): Promise<MemberView> {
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

  /**
   * Add somebody to this laboratory.
   *
   * Two outcomes, and the difference matters to the caller. A new email
   * address creates a platform account and returns a one-time password for
   * the administrator to hand over. An address that already has an account
   * attaches a membership to it and returns **no** password — the person
   * signs in with the credential they already have, and minting them a new
   * one here would reset their access to every other laboratory they work
   * for.
   *
   * That second answer does tell the administrator the address is already
   * known to the platform. It is the narrowest disclosure available: the
   * alternative is handing out a password that silently breaks somebody
   * else's sign-in, and the administrator is inviting this exact person by
   * name regardless.
   */
  async invite(
    context: TenantContext,
    input: {
      email: string;
      name: string;
      phone?: string;
      roleIds?: string[];
      branchIds?: string[];
    },
  ): Promise<MemberCredentialView> {
    const roleIds = input.roleIds ?? [];
    const branchIds = input.branchIds ?? [];

    // Everything that can be refused is refused before anything is written,
    // and `null` says this membership does not exist yet — so the guard
    // against an administrator stripping their own role management cannot
    // apply to it.
    await this.rolesService.validateMembershipRoles(context, null, roleIds);
    await this.assertBranchesOwned(context, branchIds);

    /**
     * The credential is minted and hashed **before** the transaction opens.
     *
     * scrypt at the configured cost takes about 300ms and 64MB. Doing that
     * inside a transaction would hold a PostgreSQL connection for the whole
     * of it, which at a shift change is how a connection pool runs dry.
     */
    const knownAlready = await this.users.exists({ where: { email: input.email } });
    const temporaryPassword = knownAlready ? null : generateTemporaryPassword();
    const passwordHash =
      temporaryPassword === null ? null : await this.passwords.hash(temporaryPassword);

    return this.dataSource.transaction(async (manager) => {
      const users = manager.getRepository(User);
      const existing = await users.findOne({ where: { email: input.email } });

      let userId: string;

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
      } else {
        if (passwordHash === null) {
          // The address existed when checked and does not now. Users are
          // never deleted, so this is unreachable in practice; refusing
          // beats hashing a password while holding the transaction open.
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
        // Null whenever the account already existed, including when the
        // pre-check and the transaction disagreed about it.
        temporaryPassword: existing ? null : temporaryPassword,
        existingAccount: existing !== null,
      };
    });
  }

  /**
   * Change a member's name or phone number.
   *
   * These live on the global `users` row, so this is refused for anybody who
   * also works for another laboratory — see the note on this class.
   */
  async update(
    context: TenantContext,
    membershipId: string,
    changes: { name?: string; phone?: string },
  ): Promise<MemberView> {
    const membership = await this.memberships(context).findByIdOrFail(membershipId, {
      relations: { user: true },
    });

    await this.assertSoleTenant(
      context,
      membership.userId,
      "change this person's details",
      "Ask them to have it changed by a laboratory they belong to only once.",
    );

    const user = membership.user;
    if (changes.name !== undefined) user.name = changes.name;
    if (changes.phone !== undefined) user.phone = changes.phone === "" ? null : changes.phone;
    await this.users.save(user);

    return this.findOne(context, membershipId);
  }

  /**
   * Grant or revoke access to this laboratory.
   *
   * Takes effect on the member's very next request: tenant context is
   * rebuilt from this row every time, and anything but `ACTIVE` resolves to
   * no context at all (docs/MULTI_TENANCY.md §19). Their session is not
   * destroyed and does not need to be — it simply stops resolving a tenancy.
   *
   * Nothing is deleted. A member who leaves is retired, because their name
   * is on the results they verified and the payments they took
   * (`AGENTS.md`, non-negotiable rules).
   */
  async setStatus(
    context: TenantContext,
    membershipId: string,
    status: AccountStatus,
  ): Promise<MemberView> {
    const membership = await this.memberships(context).findByIdOrFail(membershipId);

    /**
     * Refusing this is also what keeps the laboratory from locking itself
     * out, with no further guard needed.
     *
     * Reaching this method at all means the caller holds `user:manage` and
     * their own membership is `ACTIVE` — a suspended one resolves no tenant
     * context, so the request would never arrive. Since they cannot be the
     * member being retired, at least one active administrator always
     * survives every retirement: the one performing it.
     *
     * The permission itself is recoverable by a different route anyway. Only
     * `role:manage` is genuinely terminal if lost, and `RolesService` guards
     * that one directly — anyone holding it can grant `user:manage` back.
     */
    if (membership.id === context.membershipId) {
      throw new BadRequestException({
        code: ApiErrorCode.CONFLICT,
        message:
          "You cannot change your own access. Ask another administrator to do it, " +
          "so that a mistake never locks the person making it out.",
      });
    }

    /**
     * The account owner's access is not withdrawable.
     *
     * The guard above keeps an administrator from locking *themselves* out;
     * this one keeps a laboratory from losing the one membership that holds
     * every permission by construction. Ownership is not transferable yet,
     * so there would be no way back: with the owner retired, nothing could
     * restore a `role:manage` grant somebody had meanwhile removed.
     *
     * It is checked on the owner's row rather than on the caller's, so it
     * refuses an owner's own attempt too — which the guard above has already
     * done, and which stays true if ownership ever becomes transferable.
     */
    if (membership.isOwner) {
      throw new BadRequestException({
        code: ApiErrorCode.CONFLICT,
        message:
          "The account owner's access cannot be changed. They own this laboratory account, " +
          "so withdrawing it would leave nobody able to restore anyone else's.",
      });
    }

    await this.memberships(context).update({ id: membership.id }, { status });

    return this.findOne(context, membershipId);
  }

  /**
   * Replace a member's branch grants wholesale.
   *
   * A replacement rather than add/remove deltas, for the same reason role
   * permissions are replaced: two administrators editing one member
   * concurrently end with one of their intended sets rather than a merge of
   * both.
   *
   * An empty list is legitimate and means no branch access. It never means
   * all of them — that reading is how branch isolation stops existing
   * (docs/MULTI_TENANCY.md §11).
   */
  async setBranches(
    context: TenantContext,
    membershipId: string,
    branchIds: string[],
  ): Promise<MemberView> {
    const membership = await this.memberships(context).findByIdOrFail(membershipId);
    await this.assertBranchesOwned(context, branchIds);

    await this.dataSource.transaction(async (manager) => {
      await this.replaceBranchGrants(manager, context, membership.id, branchIds);
    });

    return this.findOne(context, membershipId);
  }

  /**
   * Mint a new one-time password for a member who cannot sign in.
   *
   * Refused for anybody who also belongs to another laboratory: the password
   * is one credential across the whole platform, so resetting it here would
   * take over their access everywhere. There is no self-service recovery yet
   * for that case, and inventing one in a tenant-scoped route is not the
   * place to start.
   */
  async resetPassword(
    context: TenantContext,
    membershipId: string,
  ): Promise<{ membershipId: string; temporaryPassword: string }> {
    const membership = await this.memberships(context).findByIdOrFail(membershipId);

    await this.assertSoleTenant(
      context,
      membership.userId,
      "reset this person's password",
      "It is the same sign-in they use elsewhere, so resetting it here would " +
        "take over their access to another laboratory.",
    );

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await this.passwords.hash(temporaryPassword);

    await this.users.update({ id: membership.userId }, { passwordHash });

    return { membershipId, temporaryPassword };
  }

  // ---------------------------------------------------------------- helpers

  private memberships(context: TenantContext) {
    return this.factory.for(TenantMembership, context);
  }

  /** Every branch id must belong to this laboratory, or the grant is refused. */
  private async assertBranchesOwned(context: TenantContext, branchIds: string[]): Promise<void> {
    if (branchIds.length === 0) return;

    const branches = this.factory.for(Branch, context);
    const found = await branches.count({ where: { id: In(branchIds) } });

    // Another tenant's branch is reported as not found, never as forbidden
    // — a 403 would confirm it exists (`AGENTS.md`, non-negotiable rules).
    if (found !== branchIds.length) {
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "One or more branches were not found.",
      });
    }
  }

  private async replaceBranchGrants(
    manager: EntityManager,
    context: TenantContext,
    membershipId: string,
    branchIds: string[],
  ): Promise<void> {
    const repository = manager.getRepository(BranchMembership);
    await repository.delete({ membershipId, tenantId: context.tenantId });

    if (branchIds.length === 0) return;

    await repository.save(
      branchIds.map((branchId) =>
        repository.create({ tenantId: context.tenantId, membershipId, branchId }),
      ),
    );
  }

  /**
   * Refuse a write to a shared identity.
   *
   * `tenant_memberships` is read here without a tenant predicate, which is
   * the point: the question is whether this person belongs to a laboratory
   * *other* than the caller's, and a scoped read cannot answer it. Only a
   * boolean is derived from it, about a person the caller already named by
   * email address.
   */
  private async assertSoleTenant(
    context: TenantContext,
    userId: string,
    action: string,
    remedy: string,
  ): Promise<void> {
    const elsewhere = await this.allMemberships.exists({
      where: { userId, tenantId: Not(context.tenantId), status: "ACTIVE" },
    });

    if (!elsewhere) return;

    throw new ForbiddenException({
      code: ApiErrorCode.FORBIDDEN,
      message: `This person also works for another laboratory, so you cannot ${action}. ${remedy}`,
    });
  }

  /** One member, read back on a transaction already in progress. */
  private async viewOf(
    context: TenantContext,
    manager: EntityManager,
    membershipId: string,
  ): Promise<MemberView> {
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

  /**
   * Attach roles and branches to a page of memberships.
   *
   * Two queries for the whole page rather than two per row: a staff list is
   * short, but the shape that makes it short is the one worth writing down.
   */
  private async decorate(
    context: TenantContext,
    memberships: readonly TenantMembership[],
    manager?: EntityManager,
  ): Promise<MemberView[]> {
    if (memberships.length === 0) return [];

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
        .innerJoin(
          "roles",
          "role",
          "role.id = assignment.role_id AND role.tenant_id = assignment.tenant_id",
        )
        .andWhere("assignment.membershipId IN (:...ids)", { ids })
        .select(["assignment.membership_id AS membership_id", "role.id AS id", "role.name AS name"])
        .orderBy("role.name", "ASC")
        .getRawMany(),

      grants
        .createQueryBuilder("branchGrant")
        .innerJoin(
          "branches",
          "branch",
          "branch.id = branchGrant.branch_id AND branch.tenant_id = branchGrant.tenant_id",
        )
        .andWhere("branchGrant.membershipId IN (:...ids)", { ids })
        .select([
          "branchGrant.membership_id AS membership_id",
          "branch.id AS id",
          "branch.name AS name",
          "branch.code AS code",
        ])
        .orderBy("branch.name", "ASC")
        .getRawMany(),
    ])) as [
      { membership_id: string; id: string; name: string }[],
      { membership_id: string; id: string; name: string; code: string }[],
    ];

    const rolesBy = new Map<string, MemberRoleView[]>();
    for (const row of roleRows) {
      rolesBy.set(row.membership_id, [
        ...(rolesBy.get(row.membership_id) ?? []),
        { id: row.id, name: row.name },
      ]);
    }

    const branchesBy = new Map<string, MemberBranchView[]>();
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
}
