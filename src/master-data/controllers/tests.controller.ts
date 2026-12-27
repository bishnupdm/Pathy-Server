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

import { HEAVY, RequestCost } from "../../auth/decorators/request-cost.decorator.js";
import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { CatalogueService } from "../catalogue.service.js";
import { SetStatusDto } from "../dto/catalogue.dto.js";

import { ImportTestsDto } from "../dto/test-import.dto.js";
import { CreateTestDto, TestQueryDto, UpdateTestDto } from "../dto/test.dto.js";
import { Test } from "../entities/test.entity.js";
import { needsAttention } from "../specimen-configuration.js";
import { TestImportService } from "../test-import.service.js";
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
    private readonly imports: TestImportService,
  ) {}

  @RequirePermissions("masterdata:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: TestQueryDto) {
    const { rows, meta } = await this.catalogue.list(Test, tenant, query, {
      equals: {
        departmentId: query.departmentId,
        sampleTypeId: query.sampleTypeId,
        resultType: query.resultType,
      },
      where: query.attention ? needsAttention("record") : undefined,
    });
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

  /**
   * Create many tests, with their parameters and first reference ranges,
   * from CSV or JSON (`docs/API.md` §12.1).
   *
   * **Always 200, never 201**, and `applied` in the body says whether
   * anything was written. A dry run creates nothing, and an apply that found
   * a bad row creates nothing either — answering 201 for either would be a
   * lie, and answering 400 would force the report into an error envelope
   * whose `details` is a flat `string[]`, losing the line numbers that make
   * the report worth reading.
   *
   * No new permission code: this writes exactly what `POST /tests` and
   * `POST /tests/:id/parameters` write, so it needs exactly what they need.
   */
  @RequirePermissions("masterdata:manage")
  @RequestCost(HEAVY)
  @Post("import")
  @HttpCode(HttpStatus.OK)
  importTests(@CurrentTenant() tenant: TenantContext, @Body() dto: ImportTestsDto) {
    return this.imports.importTests(tenant, dto);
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
