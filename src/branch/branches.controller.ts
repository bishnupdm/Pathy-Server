import {
  Body,
  Controller,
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

import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";

import { BranchesService } from "./branches.service.js";
import {
  BranchQueryDto,
  CreateBranchDto,
  SetBranchStatusDto,
  UpdateBranchDto,
} from "./dto/branch.dto.js";

/**
 * Branch administration (docs/API.md §11.2).
 *
 * Shares the `branches` path with `ReportIdentityController`, which owns
 * `:id/report-identity` and `:id/signatories`. The split is intentional:
 * what a branch *is* belongs here under `branch:manage`, and what it
 * *prints* belongs there with the file handling that needs
 * (docs/PHASES.md Phase 12.1).
 *
 * No DELETE — a branch is retired. Every visit, order, invoice, payment,
 * sample and report references one.
 */
@Controller({ path: "branches", version: "1" })
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @RequirePermissions("branch:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: BranchQueryDto) {
    const { rows, meta } = await this.branches.list(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("branch:manage")
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateBranchDto) {
    return this.branches.create(tenant, dto);
  }

  @RequirePermissions("branch:manage")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateBranchDto,
  ) {
    return this.branches.update(tenant, id, dto);
  }

  @RequirePermissions("branch:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetBranchStatusDto,
  ) {
    return this.branches.setStatus(tenant, id, dto.status);
  }

  /**
   * Declared last by convention rather than necessity: a path parameter
   * never spans a `/`, so `:id` cannot swallow the `:id/report-identity`
   * and `:id/signatories` routes `ReportIdentityController` registers on
   * this same prefix. Keeping the catch-all shape at the bottom means that
   * stays true of whatever is added above it.
   */
  @RequirePermissions("branch:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.branches.findOne(tenant, id);
  }
}
