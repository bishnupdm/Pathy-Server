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
import { CreateOrganismDto, UpdateOrganismDto } from "../dto/result-configuration.dto.js";
import { Organism } from "../entities/organism.entity.js";

/**
 * The organism master (docs/PHASES.md Phase 11.1).
 *
 * One axis of the susceptibility grid Phase 11.3 builds. It reuses
 * `masterdata:read` / `masterdata:manage` rather than introducing codes of
 * its own: this is laboratory configuration like every other catalogue
 * here, and a permission code is contract that can never be renamed
 * (`permission-catalogue.ts`).
 */
@Controller({ path: "organisms", version: "1" })
export class OrganismsController {
  constructor(private readonly catalogue: CatalogueService) {}

  @RequirePermissions("masterdata:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: CatalogueQueryDto) {
    const { rows, meta } = await this.catalogue.list(Organism, tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("masterdata:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.catalogue.findOne(Organism, tenant, id);
  }

  @RequirePermissions("masterdata:manage")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateOrganismDto) {
    return this.catalogue.create(Organism, tenant, { ...dto });
  }

  @RequirePermissions("masterdata:manage")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrganismDto,
  ) {
    return this.catalogue.update(Organism, tenant, id, { ...dto });
  }

  @RequirePermissions("masterdata:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.catalogue.setStatus(Organism, tenant, id, dto.status);
  }

  @RequirePermissions("masterdata:manage")
  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.catalogue.remove(Organism, tenant, id);
    return { deleted: true };
  }
}
