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

import { CreateTestDto, UpdateTestDto } from "../dto/test.dto.js";
import { Test } from "../entities/test.entity.js";
import { TestsService } from "../tests.service.js";

/**
 * Diagnostic tests (docs/DATABASE.md §11).
 *
 * `price` is the current catalogue price. Changing it never rewrites an
 * existing order: order items snapshot what they were billed
 * (docs/DATABASE.md §20, §43).
 */
@Controller({ path: "tests", version: "1" })
export class TestsController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly tests: TestsService,
  ) {}

  @RequirePermissions("masterdata:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: CatalogueQueryDto) {
    const { rows, meta } = await this.catalogue.list(Test, tenant, query);
    return withMeta(rows, meta);
  }

  /** The test with its parameters, their options and current ranges. */
  @RequirePermissions("masterdata:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.tests.detail(tenant, id);
  }

  @RequirePermissions("masterdata:manage")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateTestDto) {
    return this.tests.create(tenant, dto);
  }

  @RequirePermissions("masterdata:manage")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateTestDto,
  ) {
    return this.tests.update(tenant, id, dto);
  }

  @RequirePermissions("masterdata:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.catalogue.setStatus(Test, tenant, id, dto.status);
  }

  @RequirePermissions("masterdata:manage")
  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.catalogue.remove(Test, tenant, id);
    return { deleted: true };
  }
}
