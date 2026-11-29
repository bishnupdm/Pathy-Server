# auth/

Authentication — establishing **who** the caller is (`docs/PHASES.md` §9).

It deliberately answers nothing about **what they may do**. Tenant membership
and the active tenant are Phase 4; permissions are Phase 5. Nothing here
grants access to a laboratory's data.

## Shape

| Piece             | Role                                                  |
| ----------------- | ----------------------------------------------------- |
| `PasswordService` | scrypt hashing and constant-time verification         |
| `TokenService`    | Signs access tokens; mints and digests refresh tokens |
| `AuthService`     | Login, rotation, revocation, session resolution       |
| `JwtAuthGuard`    | Global, default-deny authentication                   |
| `Session` entity  | One refresh-token lifetime per signed-in device       |

## Three decisions worth knowing

**Default-deny.** `JwtAuthGuard` is bound with `APP_GUARD`, so every route in
the application requires a valid session unless it carries `@Public()`.
Forgetting to protect a new endpoint is impossible; exposing one is a
deliberate, greppable act.

**The guard checks the database, not just the signature.** A signed token
proves it was issued; it cannot prove the session still stands. Without the
session lookup, a revoked session would keep working until its access token
expired — exactly the failure that makes stateless tokens unsafe where an
administrator must cut off access now (`docs/MULTI_TENANCY.md` §19).

**The access token carries no authority.** Claims are `sub`, `sid` and
`email`. A token is believed for its whole lifetime, so anything embedded in
it is a snapshot that cannot be revoked. Tenant and permission decisions are
made per request, against current state.

## Tokens

|         | Lifetime                      | Where it lives                         | Revocable        |
| ------- | ----------------------------- | -------------------------------------- | ---------------- |
| Access  | 15 min (configurable, max 1h) | Client memory, `Authorization: Bearer` | No — expiry only |
| Refresh | 30 days (configurable)        | httpOnly cookie, path `/api/v1/auth`   | Yes, immediately |

Refresh tokens **rotate**: each refresh mints a new session and closes the
old one. Presenting an already-rotated token means two parties hold it, which
only happens if it was captured — so every session for that user is revoked
rather than the request merely being refused.

Only the SHA-256 digest of a refresh token is stored. A leaked database
backup yields no usable credentials.

## Creating a local account

There is no user-management API until Phase 5, so:

```bash
npm run user:create --workspace labman-server -- <email> <password> [name]
```

Development only — it refuses to run with `NODE_ENV=production`.

## Not done here

- **Login rate limiting / lockout.** Nothing currently slows repeated
  password guesses. scrypt makes each attempt cost ~300ms of server CPU,
  which is a throttle of sorts and also a denial-of-service surface. This
  belongs to Phase 16 (`docs/PHASES.md` §26).
- **Expired-session cleanup** runs only when `purgeExpiredSessions` is
  called; nothing schedules it yet.
- Password reset, email verification, MFA, and account lockout.
