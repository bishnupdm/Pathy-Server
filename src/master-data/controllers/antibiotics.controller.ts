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
import { CreateAntibioticDto, UpdateAntibioticDto } from "../dto/result-configuration.dto.js";
import { Antibiotic } from "../entities/antibiotic.entity.js";

/**
 * The antibiotic master (docs/PHASES.md Phase 11.1).
 *
 * The other axis of Phase 11.3's susceptibility grid, and the same
 * catalogue shape as the organism master beside it: the two differ only in
 * the one field each adds, which is not enough difference to be worth a
 * second abstraction.
 */
@Controller({ path: "antibiotics", version: "1" })
export class AntibioticsController {
  constructor(private readonly catalogue: CatalogueService) {}

  @RequirePermissions("masterdata:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: CatalogueQueryDto) {
    const { rows, meta } = await this.catalogue.list(Antibiotic, tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("masterdata:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.catalogue.findOne(Antibiotic, tenant, id);
  }

  @RequirePermissions("masterdata:manage")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateAntibioticDto) {
    return this.catalogue.create(Antibiotic, tenant, { ...dto });
  }

  @RequirePermissions("masterdata:manage")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateAntibioticDto,
  ) {
    return this.catalogue.update(Antibiotic, tenant, id, { ...dto });
  }

  @RequirePermissions("masterdata:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.catalogue.setStatus(Antibiotic, tenant, id, dto.status);
  }

  @RequirePermissions("masterdata:manage")
  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.catalogue.remove(Antibiotic, tenant, id);
    return { deleted: true };
  }
}
