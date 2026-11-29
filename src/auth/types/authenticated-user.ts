/**
 * Who the caller is — and deliberately nothing about what they may do.
 *
 * Identity only. The tenancy a request operates in lives alongside this as
 * `TenantContext`, resolved from the session row on every request.
 *
 * Neither is carried in the access token: a token is issued once and believed
 * for its whole lifetime, so anything inside it is a snapshot that cannot be
 * revoked (docs/MULTI_TENANCY.md §19).
 */
export interface AuthenticatedUser {
  readonly userId: string;
  readonly email: string;
  readonly sessionId: string;
}

declare module "express" {
  interface Request {
    user?: AuthenticatedUser;
  }
}
