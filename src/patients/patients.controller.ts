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
import { VisitsService } from "../visits/visits.service.js";
import { SetConsentDto } from "../reports/dto/delivery.dto.js";
import { DeliveryConsentService } from "./delivery-consent.service.js";
import { PatientsService } from "./patients.service.js";
import { CreatePatientDto, PatientQueryDto, UpdatePatientDto } from "./dto/patient.dto.js";

/**
 * Patients (docs/DATABASE.md §17, docs/PHASES.md §13).
 *
 * The receptionist's workflow is search-first by design: find the patient,
 * and register only if they are genuinely new. Every route here is
 * tenant-scoped by the guard chain and every query runs through
 * `TenantScopedRepository`, so one laboratory's patients are invisible to
 * another — and a request for someone else's patient is answered 404, never
 * 403, because a 403 would confirm they exist.
 *
 * There is no delete. Visits reference patients, and a laboratory's
 * obligation to its records outlives its interest in tidying them
 * (docs/DATABASE.md §43).
 */
@Controller({ path: "patients", version: "1" })
export class PatientsController {
  constructor(
    private readonly patients: PatientsService,
    private readonly visits: VisitsService,
  ) {}

  @RequirePermissions("patient:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: PatientQueryDto) {
    const { rows, meta } = await this.patients.list(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("patient:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.patients.findOne(tenant, id);
  }

  /**
   * The patient's history (docs/PHASES.md §13).
   *
   * Visits, for now: orders, results and reports join it in the phases that
   * introduce them. Requires `visit:read` as well as `patient:read` —
   * `@RequirePermissions` demands all of the codes it lists, and this
   * endpoint genuinely returns both kinds of record.
   *
   * The visits it returns are confined to the branches the caller may act
   * in, exactly as the visit list is: a patient record is tenant-wide, but
   * what happened to them at a branch is not (docs/MULTI_TENANCY.md §11).
   */
  @RequirePermissions("patient:read", "visit:read")
  @Get(":id/history")
  async history(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: PatientQueryDto,
  ) {
    const patient = await this.patients.findOne(tenant, id);
    const { rows, meta } = await this.visits.list(tenant, {
      ...query,
      patientId: id,
      status: "ALL",
    });

    return withMeta({ patient, visits: rows }, meta);
  }

  @RequirePermissions("patient:create")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreatePatientDto) {
    return this.patients.create(tenant, dto);
  }

  @RequirePermissions("patient:update")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdatePatientDto,
  ) {
    return this.patients.update(tenant, id, dto);
  }
}

/**
 * Whether a patient has agreed to be sent their reports a given way
 * (docs/PHASES.md Phase 12.3, docs/API.md §21).
 *
 * `patient:read` / `patient:update`, not a report code: consent is a property
 * of the person, recorded by whoever is registering or updating them — which
 * is a receptionist at the desk, and the moment they can simply ask.
 */
@Controller({ path: "patients", version: "1" })
export class DeliveryConsentController {
  constructor(private readonly consents: DeliveryConsentService) {}

  @RequirePermissions("patient:read")
  @Get(":id/delivery-consent")
  find(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.consents.find(tenant, id);
  }

  /**
   * 200 rather than 201: consent is one answer per channel that is replaced,
   * never a list of answers that grows.
   */
  @RequirePermissions("patient:update")
  @Put(":id/delivery-consent")
  @HttpCode(HttpStatus.OK)
  set(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetConsentDto,
  ) {
    return this.consents.set(tenant, id, dto.channel, dto.granted);
  }
}
