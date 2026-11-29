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

import { SampleType } from "../entities/sample-type.entity.js";

/**
 * Sample types (docs/DATABASE.md §9).
 *
 * Every route is tenant-scoped by the guard chain and every query runs
 * through `TenantScopedRepository`, so one laboratory's configuration is
 * never visible to another. Retiring a record is the normal alternative to
 * deleting it — orders and results created against it must keep resolving it
 * (docs/DATABASE.md §43).
 */
@Controller({ path: "sample-types", version: "1" })
export class SampleTypesController {
  constructor(private readonly catalogue: CatalogueService) {}

  @RequirePermissions("masterdata:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: CatalogueQueryDto) {
    const { rows, meta } = await this.catalogue.list(SampleType, tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("masterdata:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.catalogue.findOne(SampleType, tenant, id);
  }

  @RequirePermissions("masterdata:manage")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateCatalogueItemDto) {
    return this.catalogue.create(SampleType, tenant, { ...dto });
  }

  @RequirePermissions("masterdata:manage")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateCatalogueItemDto,
  ) {
    return this.catalogue.update(SampleType, tenant, id, { ...dto });
  }

  @RequirePermissions("masterdata:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.catalogue.setStatus(SampleType, tenant, id, dto.status);
  }

  @RequirePermissions("masterdata:manage")
  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.catalogue.remove(SampleType, tenant, id);
    return { deleted: true };
  }
}
