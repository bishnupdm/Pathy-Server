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
  /**
   * Their own name and telephone number, from the same `users` row the
   * session was resolved against.
   *
   * Identity, which is what this type is for — and free: the row is already
   * loaded by `resolveAuthenticatedUser`, so `GET /auth/me` answers with
   * them rather than reading the user a second time. `phone` is nullable
   * because the column is; nobody is required to have one.
   */
  readonly name: string;
  readonly phone: string | null;
  readonly sessionId: string;
}

declare module "express" {
  interface Request {
    user?: AuthenticatedUser;
  }
}
