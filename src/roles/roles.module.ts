import { Global, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { MembershipPermission } from "./entities/membership-permission.entity.js";
import { MembershipRole } from "./entities/membership-role.entity.js";
import { Permission } from "./entities/permission.entity.js";
import { Role } from "./entities/role.entity.js";
import { RolePermission } from "./entities/role-permission.entity.js";
import { PermissionGuard } from "./guards/permission.guard.js";
import { PermissionService } from "./permission.service.js";
import { PermissionsController } from "./permissions.controller.js";
import { RolesController } from "./roles.controller.js";
import { RolesService } from "./roles.service.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";

/**
 * Roles and permissions (docs/PHASES.md §11).
 *
 * Global because `TenantModule` resolves permissions while building each
 * request's context, and every future module will assert them. `PermissionGuard`
 * is exported rather than registered as its own `APP_GUARD` — it runs as the
 * last link of `RequestContextGuard`, so the order relative to authentication
 * and tenancy is explicit rather than dependent on module initialisation.
 */
@Global()
@Module({
  // `TenantMembership` is registered here as well as in `TenantModule`:
  // role assignment has to ask whether its target owns the account before it
  // writes (`assertNotOwner`). `forFeature` is per-module by design, and the
  // repository it yields is the same one.
  imports: [
    TypeOrmModule.forFeature([
      Role,
      Permission,
      RolePermission,
      MembershipRole,
      MembershipPermission,
      TenantMembership,
    ]),
  ],
  controllers: [RolesController, PermissionsController],
  providers: [PermissionService, RolesService, PermissionGuard],
  exports: [PermissionService, RolesService, PermissionGuard],
})
export class RolesModule {}
