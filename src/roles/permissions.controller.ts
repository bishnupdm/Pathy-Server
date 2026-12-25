import { Controller, Get } from "@nestjs/common";

import { RolesService } from "./roles.service.js";

/**
 * The permission catalogue.
 *
 * Read-only: permissions are platform-global definitions seeded by migration,
 * not tenant data (docs/DATABASE.md §6). A laboratory chooses which of them
 * to grant — it does not invent new ones, because a code that no part of the
 * software checks grants nothing.
 *
 * ## It declares no permission code, deliberately
 *
 * It required `role:read` until 2026-12-25. Access is configured per member
 * now, so the two screens that need this list hold **different** codes —
 * the role editor `role:read`, the member permission editor `user:manage` —
 * and `@RequirePermissions` requires *all* of what it lists, not any. Gating
 * on either one would break the other screen.
 *
 * That is a reason to look at what is actually being protected: a list of
 * the code names this software checks, identical for every laboratory on the
 * platform and written out in `docs/API.md` §11. Knowing a code exists
 * authorises nothing — the same carve-out that lets `/auth/me` name your own
 * roles without one. The route is still default-deny in the sense that
 * matters: `JwtAuthGuard` is global and `TenantContextGuard` applies, so it
 * needs a live session in an active laboratory.
 */
@Controller({ path: "permissions", version: "1" })
export class PermissionsController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  async list() {
    const permissions = await this.rolesService.catalogue();
    return {
      permissions: permissions.map((permission) => ({
        code: permission.code,
        description: permission.description,
      })),
    };
  }
}
