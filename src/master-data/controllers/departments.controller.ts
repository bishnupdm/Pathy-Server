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
  Query,
} from "@nestjs/common";

import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { CatalogueService } from "../catalogue.service.js";
import {
  CreateCatalogueItemDto,
  SetStatusDto,
  UpdateCatalogueItemDto,
  CatalogueQueryDto,
} from "../dto/catalogue.dto.js";

import { Department } from "../entities/department.entity.js";

/**
 * Departments (docs/DATABASE.md §8).
 *
 * Every route is tenant-scoped by the guard chain and every query runs
 * through `TenantScopedRepository`, so one laboratory's configuration is
 * never visible to another. Retiring a record is the normal alternative to
 * deleting it — orders and results created against it must keep resolving it
 * (docs/DATABASE.md §43).
 */
@Controller({ path: "departments", version: "1" })
export class DepartmentsController {
  constructor(private readonly catalogue: CatalogueService) {}

  @RequirePermissions("masterdata:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: CatalogueQueryDto) {
    const { rows, meta } = await this.catalogue.list(Department, tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("masterdata:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.catalogue.findOne(Department, tenant, id);
  }

  @RequirePermissions("masterdata:manage")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateCatalogueItemDto) {
    return this.catalogue.create(Department, tenant, { ...dto });
  }

  @RequirePermissions("masterdata:manage")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateCatalogueItemDto,
  ) {
    return this.catalogue.update(Department, tenant, id, { ...dto });
  }

  @RequirePermissions("masterdata:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.catalogue.setStatus(Department, tenant, id, dto.status);
  }

  @RequirePermissions("masterdata:manage")
  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.catalogue.remove(Department, tenant, id);
    return { deleted: true };
  }
}
