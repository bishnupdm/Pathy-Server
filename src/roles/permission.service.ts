import { ForbiddenException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { MembershipPermission } from "./entities/membership-permission.entity.js";
import { PERMISSION_CODES } from "./permission-catalogue.js";

@Injectable()
export class PermissionService {
  constructor(
    @InjectRepository(MembershipPermission)
    private readonly membershipPermissions: Repository<MembershipPermission>,
  ) {}

  /**
   * The permission codes a membership currently holds.
   *
   * **Granted directly to the membership**, not through a role. Roles were
   * the authority until 2026-12-25, when access became something a
   * laboratory configures per employee (`membership_permissions`,
   * migration `PerMemberPermissions`). The role tables still exist and
   * nothing resolves authority from them — do not re-join them here "as
   * well", or a laboratory would have two places to look when asking why
   * somebody can do something.
   *
   * Read from the database on every request, never cached across requests and
   * never carried in a token. An administrator removing a permission must
   * take effect on the caller's next action, not when their token happens to
   * expire (docs/MULTI_TENANCY.md §19, docs/PRD.md §12).
   *
   * The query is tenant-scoped at both ends: the grant is matched on
   * `(membership_id, tenant_id)`, so a row from another tenant cannot
   * contribute permissions even if one were somehow referenced.
   */
  async permissionsFor(membershipId: string, tenantId: string): Promise<Set<string>> {
    const rows: { code: string }[] = await this.membershipPermissions
      .createQueryBuilder("grant")
      .innerJoin("permissions", "permission", "permission.id = grant.permission_id")
      .where("grant.membership_id = :membershipId", { membershipId })
      .andWhere("grant.tenant_id = :tenantId", { tenantId })
      .select("permission.code", "code")
      .distinct(true)
      .getRawMany();

    return new Set(rows.map((row) => row.code));
  }

  /**
   * What the account owner holds: the whole catalogue.
   *
   * Not a role lookup. The owner's authority is
   * `tenant_memberships.is_owner`, so it cannot be edited away by an
   * administrator unchecking boxes, deleted with a role, or lost because
   * somebody renamed one — and a laboratory therefore always has one person
   * who can put the rest back. Resolved per request like every other
   * permission set, never cached and never carried in a token
   * (docs/MULTI_TENANCY.md §19).
   *
   * A fresh `Set` each call: `TenantContext.permissions` is handed to a
   * request and a shared one would make two requests able to edit each
   * other's authority.
   */
  ownerPermissions(): Set<string> {
    return new Set(PERMISSION_CODES);
  }

  /** True only if every required code is held. */
  has(context: TenantContext, ...required: readonly string[]): boolean {
    return required.every((code) => context.permissions.has(code));
  }

  /**
   * Refuse unless every required permission is held.
   *
   * Requiring *all* rather than *any* is the deliberate default: a route
   * listing two permissions is asking for both, and the failure mode of the
   * opposite convention is a route that grants more than its author meant.
   */
  assert(context: TenantContext, ...required: readonly string[]): void {
    const missing = required.filter((code) => !context.permissions.has(code));
    if (missing.length > 0) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: `Missing required permission: ${missing.join(", ")}.`,
      });
    }
  }

  /**
   * The full check from the Phase 5 completion criteria:
   *
   *   Tenant Membership + Branch Access + Permission
   *
   * Branch authorisation and permission are independent grants. Holding
   * `result:enter` does not mean holding it *at every branch*, and being
   * assigned to a branch does not imply any permission there — an action on
   * branch-scoped data needs both (docs/MULTI_TENANCY.md §11).
   */
  assertInBranch(context: TenantContext, branchId: string, ...required: readonly string[]): void {
    if (!context.authorizedBranchIds.includes(branchId)) {
      throw new ForbiddenException({
        code: ApiErrorCode.FORBIDDEN,
        message: "You are not authorised to act in that branch.",
      });
    }

    this.assert(context, ...required);
  }
}
