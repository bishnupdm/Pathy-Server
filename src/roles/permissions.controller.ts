import { Controller, Get } from "@nestjs/common";

import { RequirePermissions } from "./decorators/require-permissions.decorator.js";
import { RolesService } from "./roles.service.js";

/**
 * The permission catalogue.
 *
 * Read-only: permissions are platform-global definitions seeded by migration,
 * not tenant data (docs/DATABASE.md §6). A laboratory chooses which of them
 * its roles grant — it does not invent new ones, because a code that no part
 * of the software checks grants nothing.
 */
@Controller({ path: "permissions", version: "1" })
export class PermissionsController {
  constructor(private readonly rolesService: RolesService) {}

  @RequirePermissions("role:read")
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
