import { ForbiddenException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import type { ObjectLiteral, SelectQueryBuilder } from "typeorm";

import { Branch } from "../branch/entities/branch.entity.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import type { AccountStatus, TenantStatus } from "../database/entities/status.js";
import { PermissionService, grantedCodes } from "../roles/permission.service.js";
import { TenantMembership } from "./entities/tenant-membership.entity.js";
import type { TenantContext } from "./types/tenant-context.js";

/** A branch the session may act in, named so a client can offer a choice. */
export interface AuthorizedBranch {
  readonly id: string;
  readonly name: string;
  readonly code: string;
}

/** A tenancy the signed-in user may choose to work in. */
export interface SelectableTenant {
  readonly membershipId: string;
  readonly tenantId: string;
  readonly tenantName: string;
  readonly tenantCode: string;
}

/** What `addTo` adds to a row. Without a membership, the rest of it says nothing. */
export type TenancyRow =
  | { readonly tenancy_membership_id: null }
  | {
      readonly tenancy_membership_id: string;
      readonly tenancy_user_id: string;
      readonly tenancy_membership_status: AccountStatus;
      readonly tenancy_is_owner: boolean;
      readonly tenancy_tenant_id: string;
      readonly tenancy_tenant_code: string;
      readonly tenancy_tenant_status: TenantStatus;
      readonly tenancy_reports_included: boolean;
      readonly tenancy_branch_ids: string[];
      readonly tenancy_permissions: string[];
    };

/**
 * The branch ids a membership may act in, retired branches excluded.
 *
 * The grant and the branch's own status are both conditions. A branch that
 * has been retired stops accepting work rather than merely disappearing
 * from an administrator's list: visits, orders and samples are all
 * branch-scoped, so a grant that outlived its branch would keep letting
 * staff register work against a location the laboratory has closed.
 *
 * Checked here rather than at each write for the same reason membership
 * and tenant status are checked here — the context is rebuilt on every
 * request, so one query makes it true everywhere at once
 * (docs/MULTI_TENANCY.md §19, §28).
 */
const OPEN_BRANCHES = `ARRAY(SELECT "branchGrant"."branch_id"
           FROM "branch_memberships" AS "branchGrant"
           JOIN "branches" AS "branch" ON "branch"."id" = "branchGrant"."branch_id"
                                      AND "branch"."tenant_id" = "branchGrant"."tenant_id"
          WHERE "branchGrant"."membership_id" = "membership"."id"
            AND "branchGrant"."tenant_id" = "membership"."tenant_id"
            AND "branch"."status" = 'ACTIVE')`;

@Injectable()
export class TenantContextService {
  constructor(
    @InjectRepository(TenantMembership)
    private readonly memberships: Repository<TenantMembership>,
    @InjectRepository(Branch)
    private readonly branches: Repository<Branch>,
    private readonly permissions: PermissionService,
  ) {}

  /**
   * Have a query about a session bring its laboratory back with it.
   *
   * Every request needs both, and each separate question is a trip to the
   * database that the caller waits for. `from` reads the answer.
   *
   * `membershipId` and `userId` are columns of that query, never values.
   */
  addTo<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    membershipId: string,
    userId: string,
  ): SelectQueryBuilder<T> {
    return query
      .leftJoin(
        TenantMembership,
        "membership",
        `membership.id = ${membershipId} AND membership.userId = ${userId}`,
      )
      .leftJoin("membership.tenant", "tenant")
      .addSelect("membership.id", "tenancy_membership_id")
      .addSelect("membership.userId", "tenancy_user_id")
      .addSelect("membership.status", "tenancy_membership_status")
      .addSelect("membership.isOwner", "tenancy_is_owner")
      .addSelect("tenant.id", "tenancy_tenant_id")
      .addSelect("tenant.code", "tenancy_tenant_code")
      .addSelect("tenant.status", "tenancy_tenant_status")
      .addSelect("tenant.reportsIncluded", "tenancy_reports_included")
      .addSelect(OPEN_BRANCHES, "tenancy_branch_ids")
      .addSelect(
        grantedCodes(`"membership"."id"`, `"membership"."tenant_id"`),
        "tenancy_permissions",
      );
  }

  /**
   * The context a row describes.
   *
   * Returns null — never a partial context — whenever the tenancy is not
   * currently usable: membership revoked, tenant suspended, membership gone.
   * The caller turns that into a refusal. Three conditions are checked on
   * every request rather than trusted from login, because all three can
   * change while a session is open (docs/MULTI_TENANCY.md §19, §28).
   */
  from(row: TenancyRow): TenantContext | null {
    if (row.tenancy_membership_id === null) return null;
    if (row.tenancy_membership_status !== "ACTIVE") return null;
    // A suspended tenant keeps its data and loses its access
    // (docs/MULTI_TENANCY.md §28).
    if (row.tenancy_tenant_status !== "ACTIVE") return null;

    return {
      tenantId: row.tenancy_tenant_id,
      tenantCode: row.tenancy_tenant_code,
      userId: row.tenancy_user_id,
      membershipId: row.tenancy_membership_id,
      authorizedBranchIds: row.tenancy_branch_ids,
      // The account owner holds everything, from the membership row rather
      // than from grants — see `PermissionService.ownerPermissions`.
      permissions: row.tenancy_is_owner
        ? this.permissions.ownerPermissions()
        : new Set(row.tenancy_permissions),
      isOwner: row.tenancy_is_owner,
      reportsIncluded: row.tenancy_reports_included,
    };
  }

  /**
   * The branches a context may act in, with their names.
   *
   * `TenantContext` carries branch *ids* only, because it is rebuilt on every
   * request and names are not needed to authorise anything. A client does
   * need them: a receptionist choosing where a visit takes place must see
   * "Andheri West", not a UUID (docs/DESIGN.md §63). Resolving them here
   * keeps that lookup on the one endpoint that asks for it rather than on
   * the request path.
   *
   * Never a listing of the laboratory's branches — only of this membership's
   * grant, which is a different and smaller thing
   * (docs/MULTI_TENANCY.md §11).
   */
  async authorizedBranches(context: TenantContext): Promise<AuthorizedBranch[]> {
    if (context.authorizedBranchIds.length === 0) return [];

    const rows = await this.branches.find({
      where: { tenantId: context.tenantId, id: In([...context.authorizedBranchIds]) },
      order: { name: "ASC" },
    });

    return rows.map((branch) => ({ id: branch.id, name: branch.name, code: branch.code }));
  }

  /** Tenancies this user may select. Only usable ones are listed. */
  async selectableTenants(userId: string): Promise<SelectableTenant[]> {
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

  /**
   * Laboratories they belong to that nobody can work in just now, so that
   * somebody waiting for approval is told so rather than sent to an
   * administrator they do not have.
   */
  async closedLaboratories(userId: string): Promise<{ name: string; status: TenantStatus }[]> {
    const memberships = await this.memberships.find({
      where: { userId, status: "ACTIVE" },
      relations: { tenant: true },
    });
    return memberships
      .filter((membership) => membership.tenant.status !== "ACTIVE")
      .map(({ tenant }) => ({ name: tenant.name, status: tenant.status }));
  }

  /**
   * Resolve the membership a user is claiming, by tenant id.
   *
   * This is the one place a client-supplied tenant identifier is accepted,
   * and it is treated as a *request to select*, never as authority: the
   * membership must already exist and be active, or the selection is refused
   * (docs/MULTI_TENANCY.md §7).
   */
  async membershipForTenant(userId: string, tenantId: string): Promise<TenantMembership> {
    const membership = await this.memberships.findOne({
      where: { userId, tenantId },
      relations: { tenant: true },
    });

    // One message for "no such tenant" and "not a member of it": telling
    // them apart would let any signed-in user enumerate the platform's
    // tenants.
    if (!membership || membership.status !== "ACTIVE" || membership.tenant.status !== "ACTIVE") {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: "You do not have access to that laboratory.",
      });
    }

    return membership;
  }

  /**
   * The single membership to bind at login, when there is exactly one.
   *
   * With none or several, the session starts without a tenant and the client
   * chooses explicitly — guessing on the user's behalf would silently pick
   * which laboratory's data they are about to work in.
   */
  async soleMembership(userId: string): Promise<SelectableTenant | null> {
    const selectable = await this.selectableTenants(userId);
    return selectable.length === 1 ? (selectable[0] ?? null) : null;
  }
}
