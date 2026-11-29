import { Global, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { MembershipRole } from "./entities/membership-role.entity.js";
import { Permission } from "./entities/permission.entity.js";
import { Role } from "./entities/role.entity.js";
import { RolePermission } from "./entities/role-permission.entity.js";
import { PermissionGuard } from "./guards/permission.guard.js";
import { PermissionService } from "./permission.service.js";
import { PermissionsController } from "./permissions.controller.js";
import { RolesController } from "./roles.controller.js";
import { RolesService } from "./roles.service.js";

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
  imports: [TypeOrmModule.forFeature([Role, Permission, RolePermission, MembershipRole])],
  controllers: [RolesController, PermissionsController],
  providers: [PermissionService, RolesService, PermissionGuard],
  exports: [PermissionService, RolesService, PermissionGuard],
})
export class RolesModule {}
