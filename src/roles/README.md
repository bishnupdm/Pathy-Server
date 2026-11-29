# roles/

Role- and permission-based access control (`docs/PHASES.md` §11).

The completion criterion is that a user can only act where all three hold:

```
Tenant Membership  +  Branch Access  +  Permission
```

## Permission codes

`resource:action`, defined once in `permission-catalogue.ts` and seeded into
`permissions` by migration. They are **platform-global**: the set of things
this software can do is a property of the software, not of any laboratory
(`docs/DATABASE.md` §6). A tenant chooses which of them its roles grant.

Codes are contract. Renaming one silently widens or narrows access for every
tenant that granted it, so codes are **added, never edited** — a replacement
is a new code plus a migration that moves the grants.

An unknown code is rejected when a role is saved rather than stored, because
a typo that persists grants nothing and is invisible on the role screen.

## Resolved per request, never cached

`TenantContext.permissions` is read from the database on every request. It is
never carried in the access token and never cached between requests: a token
is believed until it expires, so a permission inside one is a permission that
cannot be withdrawn (`docs/MULTI_TENANCY.md` §19, `docs/PRD.md` §12).

Removing a grant takes effect on the caller's **next request** — verified in
`test/rbac.spec.ts` with a still-unexpired token.

`/auth/me` returns the permission list for rendering only. The server checks
again on every request regardless of what the client believes; a client-side
permission may hide an action, never authorise one.

## ALL, not ANY

`@RequirePermissions("a", "b")` requires **both**. A route asking for two is
asking for both, and the opposite convention makes it easy to write a route
that grants more than its author intended.

A route with no decorator requires no permission — but still a valid session
and an active tenant. Permissions are not default-deny because there is no
sensible default permission to demand; the decorator is how a route states
its own.

## Where the guard runs

Last in `RequestContextGuard`:

```
Request → Auth → User → Membership → TenantContext → Permission
```

A permission only means something relative to a tenancy: the same person may
verify results at one laboratory and only read them at another.

## Locking yourself out

Removing `role:manage` from your own role is refused. Without that check, the
last holder can drop it and nobody can grant it back — recovery needs
database access.

## Default roles

`DEFAULT_ROLES` maps the eight user roles in `docs/PRD.md` §4 to permission
sets, applied by `npm run tenant:create`. A **starting point, not a fixed
model** — roles are tenant-owned, so a laboratory can edit, delete or replace
any of them. The mapping is inferred from the responsibilities listed in §4
and is worth reviewing against how a real laboratory works.

`result:enter`/`result:submit` and `result:verify` are deliberately separate,
and land on different default roles: the person who enters a result and the
person who verifies it should not be the same (`docs/PRD.md` §4, §18).

## Not done here

- **User management.** `user:manage` gates role assignment, but there is no
  endpoint to invite users or create memberships — that is Phase 6 onwards.
  `npm run tenant:create` covers the bootstrap.
- **Branch-scoped permission grants.** Permissions are tenant-wide; branch
  access is a separate list. Nothing currently grants a permission _only at
  one branch_. `assertInBranch` checks both, which satisfies the Phase 5
  criterion, but per-branch grants would need a schema change.
- **Audit of permission changes** — Phase 16.
