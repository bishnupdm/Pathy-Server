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
  Query,
} from "@nestjs/common";

import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { CreateReferenceRangeDto } from "../dto/reference-range.dto.js";
import {
  CreateParameterOptionDto,
  CreateTestParameterDto,
  UpdateTestParameterDto,
} from "../dto/test.dto.js";
import { TestParameterOption } from "../entities/test-parameter-option.entity.js";
import { TestParameter } from "../entities/test-parameter.entity.js";
import { ReferenceRangesService } from "../reference-ranges.service.js";
import { TestParametersService } from "../test-parameters.service.js";
import { TestsService } from "../tests.service.js";

/**
 * Test parameters, their options and their reference ranges
 * (docs/DATABASE.md §12, §13).
 *
 * Nested under the test they belong to, because a parameter has no meaning
 * on its own and the parent is what establishes tenant ownership.
 */
@Controller({ path: "tests/:testId/parameters", version: "1" })
export class TestParametersController {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly tests: TestsService,
    private readonly ranges: ReferenceRangesService,
    private readonly parameters: TestParametersService,
  ) {}

  @RequirePermissions("masterdata:read")
  @Get()
  async list(
    @CurrentTenant() tenant: TenantContext,
    @Param("testId", ParseUUIDPipe) testId: string,
  ) {
    await this.tests.assertTestOwned(tenant, testId);

    return this.repositories
      .for(TestParameter, tenant)
      .find({ where: { testId }, order: { displayOrder: "ASC", name: "ASC" } });
  }

  @RequirePermissions("masterdata:manage")
  @Post()
  create(
    @CurrentTenant() tenant: TenantContext,
    @Param("testId", ParseUUIDPipe) testId: string,
    @Body() dto: CreateTestParameterDto,
  ) {
    return this.parameters.create(tenant, testId, dto);
  }

  @RequirePermissions("masterdata:manage")
  @Patch(":parameterId")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("testId", ParseUUIDPipe) testId: string,
    @Param("parameterId", ParseUUIDPipe) parameterId: string,
    @Body() dto: UpdateTestParameterDto,
  ) {
    return this.parameters.update(tenant, testId, parameterId, dto);
  }

  @RequirePermissions("masterdata:manage")
  @Delete(":parameterId")
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param("parameterId", ParseUUIDPipe) parameterId: string,
  ) {
    await this.parameters.remove(tenant, parameterId);
    return { deleted: true };
  }

  // ------------------------------------------------------------- options

  @RequirePermissions("masterdata:read")
  @Get(":parameterId/options")
  async listOptions(
    @CurrentTenant() tenant: TenantContext,
    @Param("parameterId", ParseUUIDPipe) parameterId: string,
  ) {
    await this.tests.assertParameterOwned(tenant, parameterId);

    return this.repositories
      .for(TestParameterOption, tenant)
      .find({ where: { testParameterId: parameterId }, order: { displayOrder: "ASC" } });
  }

  @RequirePermissions("masterdata:manage")
  @Post(":parameterId/options")
  addOption(
    @CurrentTenant() tenant: TenantContext,
    @Param("parameterId", ParseUUIDPipe) parameterId: string,
    @Body() dto: CreateParameterOptionDto,
  ) {
    return this.parameters.addOption(tenant, parameterId, dto);
  }

  @RequirePermissions("masterdata:manage")
  @Delete(":parameterId/options/:optionId")
  @HttpCode(HttpStatus.OK)
  async removeOption(
    @CurrentTenant() tenant: TenantContext,
    @Param("optionId", ParseUUIDPipe) optionId: string,
  ) {
    await this.parameters.removeOption(tenant, optionId);
    return { deleted: true };
  }

  // ---------------------------------------------------- reference ranges

  @RequirePermissions("masterdata:read")
  @Get(":parameterId/reference-ranges")
  async listRanges(
    @CurrentTenant() tenant: TenantContext,
    @Param("parameterId", ParseUUIDPipe) parameterId: string,
    @Query("history") history?: string,
  ) {
    await this.tests.assertParameterOwned(tenant, parameterId);

    return this.ranges.list(tenant, parameterId, history === "true");
  }

  /**
   * Publish a range, superseding the current one for the same gender and age
   * band. Never an in-place edit (docs/DATABASE.md §13, §43).
   */
  @RequirePermissions("masterdata:manage")
  @Post(":parameterId/reference-ranges")
  publishRange(
    @CurrentTenant() tenant: TenantContext,
    @Param("parameterId", ParseUUIDPipe) parameterId: string,
    @Body() dto: CreateReferenceRangeDto,
  ) {
    return this.parameters.setRange(tenant, parameterId, dto);
  }

  /** Close a range without replacing it. The row is kept as history. */
  @RequirePermissions("masterdata:manage")
  @Delete(":parameterId/reference-ranges/:rangeId")
  @HttpCode(HttpStatus.OK)
  retireRange(
    @CurrentTenant() tenant: TenantContext,
    @Param("rangeId", ParseUUIDPipe) rangeId: string,
  ) {
    return this.ranges.retire(tenant, rangeId);
  }
}
