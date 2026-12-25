import type { AccountStatus } from "../database/entities/status.js";

/** A branch a member may act in, named for display. */
export interface MemberBranchView {
  readonly id: string;
  readonly name: string;
  readonly code: string;
}

/**
 * One person's access to this laboratory.
 *
 * Keyed on `membershipId`, not `userId`: the membership is the tenant-owned
 * record, and it is what every route in this module addresses. The user id is
 * carried because the person behind two laboratories' memberships is one
 * account, and a screen may want to say so.
 */
export interface MemberView {
  readonly membershipId: string;
  readonly userId: string;
  readonly email: string;
  readonly name: string;
  readonly phone: string | null;
  /**
   * Access to **this** laboratory, and the only status an administrator here
   * can change. Anything other than `ACTIVE` denies every request in this
   * tenant from the member's next one onwards.
   */
  readonly status: AccountStatus;
  /**
   * The person's platform account, read-only here.
   *
   * A globally suspended account cannot sign in at all, so an administrator
   * looking at a member who insists they cannot get in needs to be able to
   * see it. Changing it is a platform-level act and no tenant route offers
   * it (docs/PRD.md §4).
   */
  readonly accountStatus: AccountStatus;
  /**
   * Whether this membership owns the laboratory account.
   *
   * One member per laboratory has it. They hold every permission, their
   * permissions cannot be configured and their access cannot be withdrawn —
   * so a screen renders ownership instead of the controls it would otherwise
   * offer, rather than offering controls the server refuses
   * (docs/DESIGN.md §64).
   */
  readonly isOwner: boolean;
  /**
   * The permission codes this member holds, granted directly to the
   * membership (`membership_permissions`, migration `PerMemberPermissions`).
   *
   * It was a list of **role names** until 2026-12-25. Access is configured
   * per employee now, so this carries the codes themselves — the same
   * strings `@RequirePermissions` names and `permission-catalogue.ts`
   * defines, so a screen groups and counts the thing the server actually
   * checks. For the **account owner** it is the whole catalogue, answered
   * from their column rather than from rows they do not have.
   */
  readonly permissions: readonly string[];
  readonly branches: readonly MemberBranchView[];
  readonly createdAt: string;
}

/**
 * The answer to an invitation or a password reset.
 *
 * `temporaryPassword` is present exactly once, in the response to the call
 * that minted it, and is null whenever no credential was created — which is
 * the case for somebody who already had a platform account. Nothing stores
 * it in recoverable form, so an administrator who loses it resets it rather
 * than looking it up.
 */
export interface MemberCredentialView {
  readonly member: MemberView;
  readonly temporaryPassword: string | null;
  /**
   * True when the invitation attached a membership to an account that
   * already existed, rather than creating one.
   */
  readonly existingAccount: boolean;
}
