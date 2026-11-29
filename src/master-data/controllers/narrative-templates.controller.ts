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
import { IsOptional, IsUUID } from "class-validator";

import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { CatalogueService } from "../catalogue.service.js";
import { CatalogueQueryDto, SetStatusDto } from "../dto/catalogue.dto.js";
import {
  CreateNarrativeTemplateDto,
  UpdateNarrativeTemplateDto,
} from "../dto/result-configuration.dto.js";
import { NarrativeTemplate } from "../entities/narrative-template.entity.js";
import { SampleType } from "../entities/sample-type.entity.js";

/** The one filter this list needs: a pathologist works one specimen at a time. */
class NarrativeTemplateQueryDto extends CatalogueQueryDto {
  @IsOptional()
  @IsUUID()
  sampleTypeId?: string;
}

/**
 * Narrative templates for histopathology and cytology
 * (docs/PHASES.md Phase 11.1, §11.4).
 *
 * Keyed on the specimen type rather than the test, because that is how a
 * pathologist reaches for one — the template for a gastric biopsy is the
 * same whatever the test was ordered as.
 *
 * Applied by **copying** the text into a result, never by reference: a
 * released report must render identically years later, and a result
 * pointing back here would change wording whenever somebody edited this row
 * (docs/DATABASE.md §43).
 */
@Controller({ path: "narrative-templates", version: "1" })
export class NarrativeTemplatesController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly repositories: TenantRepositoryFactory,
  ) {}

  @RequirePermissions("masterdata:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: NarrativeTemplateQueryDto) {
    const { rows, meta } = await this.catalogue.list(NarrativeTemplate, tenant, query, {
      equals: { sampleTypeId: query.sampleTypeId },
    });

    return withMeta(rows, meta);
  }

  @RequirePermissions("masterdata:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.catalogue.findOne(NarrativeTemplate, tenant, id);
  }

  @RequirePermissions("masterdata:manage")
  @Post()
  async create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateNarrativeTemplateDto) {
    await this.assertSampleTypeOwned(tenant, dto.sampleTypeId);
    return this.catalogue.create(NarrativeTemplate, tenant, { ...dto });
  }

  @RequirePermissions("masterdata:manage")
  @Patch(":id")
  async update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateNarrativeTemplateDto,
  ) {
    await this.assertSampleTypeOwned(tenant, dto.sampleTypeId);
    return this.catalogue.update(NarrativeTemplate, tenant, id, { ...dto });
  }

  @RequirePermissions("masterdata:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.catalogue.setStatus(NarrativeTemplate, tenant, id, dto.status);
  }

  @RequirePermissions("masterdata:manage")
  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.catalogue.remove(NarrativeTemplate, tenant, id);
    return { deleted: true };
  }

  /**
   * The composite foreign key would refuse another tenant's specimen type
   * anyway, but as a constraint violation surfacing as a 500. Checking
   * first turns it into the ordinary 404 it should be
   * (docs/MULTI_TENANCY.md §22).
   */
  private async assertSampleTypeOwned(
    tenant: TenantContext,
    sampleTypeId: string | undefined,
  ): Promise<void> {
    if (sampleTypeId) await this.repositories.for(SampleType, tenant).assertOwns(sampleTypeId);
  }
}
