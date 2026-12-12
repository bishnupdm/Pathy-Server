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
import { ExternalLaboratoriesService } from "../external-laboratories.service.js";
import { ExternalTestMappingsService } from "../external-test-mappings.service.js";
import {
  CreateExternalLaboratoryDto,
  ExternalLaboratoryQueryDto,
  SetExternalLaboratoryBranchesDto,
  SetExternalLaboratoryStatusDto,
  UpdateExternalLaboratoryDto,
} from "../dto/external-laboratory.dto.js";
import {
  CreateExternalTestMappingDto,
  ExternalTestMappingQueryDto,
} from "../dto/external-test-mapping.dto.js";

/**
 * External laboratory masters and their supported tests
 * (docs/API.md §22, docs/PHASES.md Phase 19).
 *
 * Tenant-owned configuration, so these routes take `externallab:read` and
 * `externallab:manage` — the `masterdata:*` shape, because an external
 * laboratory and its test mappings are configuration rather than a patient
 * record. Every route is tenant-scoped by the guard chain and every query
 * runs through `TenantScopedRepository`.
 *
 * Retiring a laboratory is the normal alternative to deleting it: referrals
 * raised against it must keep resolving it (docs/DATABASE.md §43), and
 * `ON DELETE RESTRICT` makes the first referral the point after which
 * deletion is permanently refused.
 */
@Controller({ path: "external-laboratories", version: "1" })
export class ExternalLaboratoriesController {
  constructor(
    private readonly laboratories: ExternalLaboratoriesService,
    private readonly mappings: ExternalTestMappingsService,
  ) {}

  @RequirePermissions("externallab:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: ExternalLaboratoryQueryDto) {
    const { rows, meta } = await this.laboratories.list(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("externallab:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.laboratories.findOne(tenant, id);
  }

  @RequirePermissions("externallab:manage")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateExternalLaboratoryDto) {
    return this.laboratories.create(tenant, dto);
  }

  @RequirePermissions("externallab:manage")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateExternalLaboratoryDto,
  ) {
    return this.laboratories.update(tenant, id, dto);
  }

  @RequirePermissions("externallab:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetExternalLaboratoryStatusDto,
  ) {
    return this.laboratories.setStatus(tenant, id, dto.status);
  }

  /**
   * Which branches may refer to this laboratory — replaced wholesale.
   *
   * A `PUT`, like `PUT /members/:id/branches`, for the reason Phase 5.1
   * gave: "which branches" is one answer, and patching it is how a branch is
   * silently left in. An empty list restores "available everywhere", which
   * is the only way back from a restriction.
   */
  @RequirePermissions("externallab:manage")
  @Put(":id/branches")
  setBranches(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetExternalLaboratoryBranchesDto,
  ) {
    return this.laboratories.setBranches(tenant, id, dto.branchIds);
  }

  @RequirePermissions("externallab:manage")
  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.laboratories.remove(tenant, id);
    return { deleted: true };
  }

  // ------------------------------------------------------------ test mappings

  @RequirePermissions("externallab:read")
  @Get(":id/tests")
  async listTests(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: ExternalTestMappingQueryDto,
  ) {
    const { rows, meta } = await this.mappings.list(tenant, id, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("externallab:manage")
  @Post(":id/tests")
  createTest(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateExternalTestMappingDto,
  ) {
    return this.mappings.create(tenant, id, dto);
  }
}
