# tenant/

Tenant isolation — making sure one laboratory can never reach another's data
(`docs/PHASES.md` §10, `docs/MULTI_TENANCY.md`).

This is a **hard gate**: PHASES.md §33 forbids continuing to Phase 5 if
isolation is unreliable.

## The rule

> Never trust `req.body.tenantId`.

There is no client-supplied tenant identifier anywhere in the authorisation
path. The active tenant is **server-side state**: it lives on the session row
as `membership_id`, and every request reads it from there.

The one place a client names a tenant is `POST /api/v1/auth/tenants/select`,
and it is treated as a _request to select_ — resolved against the caller's
memberships and refused unless an active one exists.

## Shape

| Piece                     | Role                                                     |
| ------------------------- | -------------------------------------------------------- |
| `TenantContext`           | tenantId, userId, membershipId, authorizedBranchIds      |
| `TenantContextService`    | Resolves and validates context; lists selectable tenants |
| `TenantScopedRepository`  | A repository that cannot see outside its tenant          |
| `TenantRepositoryFactory` | Produces scoped repositories; branch authorisation       |
| `TenantContextGuard`      | Refuses routes with no active tenant                     |

## Two layers, not one

Isolation is enforced twice, deliberately:

1. **The database refuses cross-tenant _references_.** Composite foreign keys
   from Phase 2 mean a test cannot point at another tenant's department, at
   the storage layer, regardless of application code.
2. **`TenantScopedRepository` refuses cross-tenant _access_.** The tenant
   predicate is applied **last**, after any caller-supplied `where`, so a
   caller passing `{ tenantId: someoneElse }` has it overwritten rather than
   honoured. Reads are scoped, writes are stamped, updates and deletes match
   nothing outside the tenant.

`docs/MULTI_TENANCY.md` §31 keeps PostgreSQL row-level security as possible
future defence-in-depth, explicitly _not_ to be added blindly, and says
application-level isolation stays mandatory either way. So it is not used
here.

## Default-deny, twice

`RequestContextGuard` (in `auth/`) composes authentication and tenancy in one
global guard:

```
Request → Auth → User → Membership → TenantContext → Authorization
```

A route needs a valid session unless it declares `@Public()`, and an active
tenant unless it declares `@TenantOptional()`. A new endpoint is protected by
default; exposing one is deliberate.

The two are composed rather than registered as two `APP_GUARD` providers,
because Nest runs those in module-initialisation order — an implicit
dependency that already broke once, with the tenant guard refusing every
request before authentication had run.

## Not found, never forbidden

Reaching for another tenant's record by id returns **404**. A 403 would
confirm the record exists, turning a permission error into a way to probe
another laboratory's data for valid identifiers. The same reasoning makes
"tenant you don't belong to" and "tenant that doesn't exist" indistinguishable.

## Revocation is immediate

Membership status, tenant status and the membership's existence are re-read on
every request, never trusted from login. Suspending a membership or a tenant
takes effect on the next request, with the user's existing token still valid —
they remain who they are, but the tenancy behind them is gone
(`docs/MULTI_TENANCY.md` §19, §28).

## Not done here

- **Permissions.** `TenantContext` deliberately carries none. They are
  resolved per request in Phase 5; a cached permission is one that cannot be
  revoked.
- **Branch-scoped entities.** Branch authorisation is implemented and tested,
  but nothing is branch-scoped yet — visits and orders arrive in Phases 7–8.
- **Tenant-aware caching, jobs and notifications** (`docs/MULTI_TENANCY.md`
  §24–§26) — none exist yet; the requirements apply when they do.
