import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from "@nestjs/common";

import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { RequirePermissions } from "./decorators/require-permissions.decorator.js";
import {
  CreateRoleDto,
  SetMembershipRolesDto,
  SetRolePermissionsDto,
  UpdateRoleDto,
} from "./dto/role.dto.js";
import { RolesService } from "./roles.service.js";

/**
 * Role management (docs/PHASES.md §11).
 *
 * Every route is tenant-scoped by the global guard chain, so a role is always
 * created in, read from and deleted within the caller's own laboratory —
 * there is no tenant identifier in any of these paths or bodies.
 *
 * Reading roles and changing them are separate permissions: a branch manager
 * may need to see who can do what without being able to change it.
 */
@Controller({ path: "roles", version: "1" })
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @RequirePermissions("role:read")
  @Get()
  list(@CurrentTenant() tenant: TenantContext) {
    return this.rolesService.list(tenant);
  }

  @RequirePermissions("role:read")
  @Get(":roleId")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("roleId", ParseUUIDPipe) roleId: string) {
    return this.rolesService.findOne(tenant, roleId);
  }

  @RequirePermissions("role:manage")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateRoleDto) {
    return this.rolesService.create(tenant, dto);
  }

  @RequirePermissions("role:manage")
  @Patch(":roleId")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("roleId", ParseUUIDPipe) roleId: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.rolesService.update(tenant, roleId, dto);
  }

  @RequirePermissions("role:manage")
  @Put(":roleId/permissions")
  setPermissions(
    @CurrentTenant() tenant: TenantContext,
    @Param("roleId", ParseUUIDPipe) roleId: string,
    @Body() dto: SetRolePermissionsDto,
  ) {
    return this.rolesService.setPermissions(tenant, roleId, dto.permissions);
  }

  @RequirePermissions("role:manage")
  @Delete(":roleId")
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param("roleId", ParseUUIDPipe) roleId: string,
  ) {
    await this.rolesService.remove(tenant, roleId);
    return { deleted: true };
  }

  /**
   * Assign roles to a member.
   *
   * Requires `user:manage`, not `role:manage`: defining what a role can do
   * and deciding who holds it are different acts, and a laboratory may well
   * want different people doing each.
   */
  @RequirePermissions("user:manage")
  @Put("/memberships/:membershipId")
  setMembershipRoles(
    @CurrentTenant() tenant: TenantContext,
    @Param("membershipId", ParseUUIDPipe) membershipId: string,
    @Body() dto: SetMembershipRolesDto,
  ) {
    return this.rolesService.setMembershipRoles(tenant, membershipId, dto.roleIds);
  }
}
