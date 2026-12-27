/**
 * Everything the server knows about the tenancy a request operates in
 * (docs/ARCHITECTURE.md §15).
 *
 * Every field is **derived on the server** from the authenticated session's
 * membership. None of it comes from the request body, a query parameter or a
 * header. That is the whole point: a client can say which laboratory it wants
 * to work in only by holding a session already bound to it
 * (docs/MULTI_TENANCY.md §7).
 *
 * ## Not every context comes from a request
 *
 * Phase 12.3 introduced the first work here that is not request-scoped: the
 * delivery worker, and the tokenised report link a patient follows with no
 * session at all. Both act within one tenant and neither has a user, so
 * `userId` and `membershipId` are nullable — see `systemContext`.
 *
 * They are nullable rather than an empty string because an empty string is a
 * value that can be written into a column and later read back as if it meant
 * somebody. `null` cannot.
 */
export interface TenantContext {
  readonly tenantId: string;
  readonly tenantCode: string;
  /**
   * The signed-in user, or null in a context that has none — a background
   * job, or a request authenticated by a report link rather than a session.
   */
  readonly userId: string | null;
  readonly membershipId: string | null;
  /**
   * Branches this membership may act in (docs/MULTI_TENANCY.md §11).
   *
   * Empty means no branch access. It never means "all branches" — a
   * permissive reading of an empty list is how branch isolation quietly
   * stops existing.
   */
  readonly authorizedBranchIds: readonly string[];
  /**
   * Permission codes this membership holds right now.
   *
   * Resolved from the database on every request — never cached between
   * requests and never carried in the access token. A token is believed
   * until it expires, so a permission embedded in one is a permission that
   * cannot be withdrawn (docs/MULTI_TENANCY.md §19, docs/PRD.md §12).
   *
   * A `Set` because the only question ever asked of it is membership.
   */
  readonly permissions: ReadonlySet<string>;
  /** The one member who owns the account (`tenant_memberships.is_owner`). */
  readonly isOwner: boolean;
  /** Whether this laboratory's plan includes reports (`FeaturesService`). */
  readonly reportsIncluded: boolean;
}

/**
 * A context for work that has a tenant but no user.
 *
 * The delivery worker builds one from the row it claimed, and the report-link
 * route from the token it resolved. Both then read through
 * `TenantScopedRepository` exactly as a request would, which is what makes
 * "background jobs must be tenant-aware" (`docs/ARCHITECTURE.md` §29) a
 * property of the code rather than a promise.
 *
 * `permissions` is deliberately **empty**. A job authorises nothing: it acts
 * on a row a person already authorised, and a job holding permissions would
 * be a way to do things no role grants. Anything here that needs to check a
 * permission has no business running in a job.
 */
export function systemContext(
  tenantId: string,
  authorizedBranchIds: readonly string[] = [],
): TenantContext {
  return {
    tenantId,
    tenantCode: "",
    userId: null,
    membershipId: null,
    authorizedBranchIds,
    permissions: new Set<string>(),
    isOwner: false,
    reportsIncluded: true,
  };
}

declare module "express" {
  interface Request {
    tenantContext?: TenantContext;
  }
}
