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
import { CatalogueQueryDto, SetStatusDto } from "../dto/catalogue.dto.js";
import { CreatePackageDto, SetPackageTestsDto, UpdatePackageDto } from "../dto/package.dto.js";

import { Package } from "../entities/package.entity.js";
import { PackagesService } from "../packages.service.js";

/** Test packages (docs/DATABASE.md §15, §16). */
@Controller({ path: "packages", version: "1" })
export class PackagesController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly packages: PackagesService,
  ) {}

  @RequirePermissions("masterdata:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: CatalogueQueryDto) {
    const { rows, meta } = await this.catalogue.list(Package, tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("masterdata:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.packages.detail(tenant, id);
  }

  @RequirePermissions("masterdata:manage")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreatePackageDto) {
    return this.packages.create(tenant, dto);
  }

  @RequirePermissions("masterdata:manage")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdatePackageDto,
  ) {
    return this.catalogue.update(Package, tenant, id, { ...dto });
  }

  /** Replaces the package contents wholesale. */
  @RequirePermissions("masterdata:manage")
  @Put(":id/tests")
  setTests(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetPackageTestsDto,
  ) {
    return this.packages.setTests(tenant, id, dto.testIds);
  }

  @RequirePermissions("masterdata:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.catalogue.setStatus(Package, tenant, id, dto.status);
  }

  @RequirePermissions("masterdata:manage")
  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.catalogue.remove(Package, tenant, id);
    return { deleted: true };
  }
}
