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
} from "@nestjs/common";

import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { CreateTestTemplateDto, UpdateTestTemplateDto } from "../dto/result-configuration.dto.js";
import { TestTemplate } from "../entities/test-template.entity.js";
import { TestsService } from "../tests.service.js";

/**
 * Interpretation and comment templates, per test
 * (docs/PHASES.md Phase 11.1).
 *
 * Nested under the test, like parameters and for the same reason: an
 * interpretation of "TSH 8.4" means nothing detached from the test it
 * interprets, and the parent is what establishes tenant ownership.
 *
 * There is no retire/reinstate pair here, unlike every other catalogue.
 * Templates are **copied** into a result when applied, so nothing ever
 * references one afterwards — the rule that configuration is retired rather
 * than deleted exists to keep historical references resolvable
 * (docs/DATABASE.md §43), and there are none to keep.
 */
@Controller({ path: "tests/:testId/templates", version: "1" })
export class TestTemplatesController {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly tests: TestsService,
  ) {}

  @RequirePermissions("masterdata:read")
  @Get()
  async list(
    @CurrentTenant() tenant: TenantContext,
    @Param("testId", ParseUUIDPipe) testId: string,
  ) {
    await this.tests.assertTestOwned(tenant, testId);

    return this.repositories
      .for(TestTemplate, tenant)
      .find({ where: { testId }, order: { kind: "ASC", displayOrder: "ASC", title: "ASC" } });
  }

  @RequirePermissions("masterdata:manage")
  @Post()
  async create(
    @CurrentTenant() tenant: TenantContext,
    @Param("testId", ParseUUIDPipe) testId: string,
    @Body() dto: CreateTestTemplateDto,
  ) {
    await this.tests.assertTestOwned(tenant, testId);

    return this.repositories.for(TestTemplate, tenant).save({ ...dto, testId });
  }

  @RequirePermissions("masterdata:manage")
  @Patch(":templateId")
  async update(
    @CurrentTenant() tenant: TenantContext,
    @Param("templateId", ParseUUIDPipe) templateId: string,
    @Body() dto: UpdateTestTemplateDto,
  ) {
    const repository = this.repositories.for(TestTemplate, tenant);
    const template = await repository.findByIdOrFail(templateId);

    // Only what the caller actually sent: an absent optional must not
    // overwrite stored prose with undefined.
    const defined = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    );

    return repository.save({ ...template, ...defined });
  }

  @RequirePermissions("masterdata:manage")
  @Delete(":templateId")
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param("templateId", ParseUUIDPipe) templateId: string,
  ) {
    const repository = this.repositories.for(TestTemplate, tenant);
    await repository.findByIdOrFail(templateId);
    await repository.delete({ id: templateId });

    return { deleted: true };
  }
}
