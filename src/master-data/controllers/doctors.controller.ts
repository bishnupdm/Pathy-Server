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
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { Transform } from "class-transformer";

import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { CatalogueService } from "../catalogue.service.js";
import { CatalogueQueryDto, SetStatusDto, trim } from "../dto/catalogue.dto.js";

import { Doctor } from "../../doctors/entities/doctor.entity.js";

class DoctorFieldsDto {
  @IsOptional() @IsString() @MaxLength(100) @Transform(trim) registrationNumber?: string;
  @IsOptional() @IsString() @MaxLength(150) @Transform(trim) specialization?: string;
  @IsOptional() @IsString() @MaxLength(30) @Transform(trim) phone?: string;
  @IsOptional() @IsEmail() @MaxLength(255) @Transform(trim) email?: string;
  @IsOptional() @IsIn(["ACTIVE", "INACTIVE"]) status?: "ACTIVE" | "INACTIVE";
}

export class CreateDoctorDto extends DoctorFieldsDto {
  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name!: string;
}

export class UpdateDoctorDto extends DoctorFieldsDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name?: string;
}

/**
 * Referring doctors (docs/DATABASE.md §14).
 *
 * Tenant-owned rather than global: each laboratory maintains its own referrer
 * list, and two laboratories recording the same physician keep separate
 * records of them.
 *
 * Search covers name and registration number — a receptionist looking up a
 * referrer has one or the other to hand, not a code.
 */
@Controller({ path: "doctors", version: "1" })
export class DoctorsController {
  constructor(private readonly catalogue: CatalogueService) {}

  @RequirePermissions("doctor:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: CatalogueQueryDto) {
    const { rows, meta } = await this.catalogue.list(Doctor, tenant, query, {
      searchFields: ["name", "registrationNumber"],
    });
    return withMeta(rows, meta);
  }

  @RequirePermissions("doctor:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.catalogue.findOne(Doctor, tenant, id);
  }

  @RequirePermissions("doctor:manage")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateDoctorDto) {
    return this.catalogue.create(Doctor, tenant, { ...dto });
  }

  @RequirePermissions("doctor:manage")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateDoctorDto,
  ) {
    return this.catalogue.update(Doctor, tenant, id, { ...dto });
  }

  @RequirePermissions("doctor:manage")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.catalogue.setStatus(Doctor, tenant, id, dto.status);
  }

  @RequirePermissions("doctor:manage")
  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    await this.catalogue.remove(Doctor, tenant, id);
    return { deleted: true };
  }
}
