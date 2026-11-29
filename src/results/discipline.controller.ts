import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";

import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { MicrobiologyService } from "./microbiology.service.js";
import { NarrativeService } from "./narrative.service.js";
import { RejectResultsDto } from "./dto/result.dto.js";
import { AmendMicroResultDto, SaveMicroResultDto, SubmitMicroResultDto } from "./dto/micro.dto.js";
import {
  AmendNarrativeResultDto,
  ApplyNarrativeTemplateDto,
  SaveNarrativeResultDto,
  SubmitNarrativeResultDto,
} from "./dto/narrative.dto.js";

/**
 * Microbiology result entry (docs/PHASES.md Phase 11.3, docs/API.md §17.1).
 *
 * The routes hang off `order-items` for the same reason the quantitative
 * ones do: the unit of entry is the ordered test. A culture is read,
 * checked and signed off as one sheet.
 *
 * `micro-result` singular, and no `POST /micro-results`: there is exactly
 * one culture per ordered test and it is created by writing to it, never
 * by asking for one. Nothing here has a `DELETE` either — removing an
 * isolate is posting the sheet without it, and removing a culture is what
 * a rejection back to the bench is for.
 *
 * The permission codes are the same three every discipline uses. Phase 11
 * adds none: `result:enter` to key a culture in, `result:submit` with it to
 * state one, `result:verify` to sign it.
 */
@Controller({ path: "order-items", version: "1" })
export class MicrobiologyController {
  constructor(private readonly micro: MicrobiologyService) {}

  @RequirePermissions("result:read")
  @Get(":id/micro-result")
  sheet(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.micro.sheet(tenant, id);
  }

  /**
   * Save what has been read so far.
   *
   * 200 rather than 201: the culture exists as a consequence of the order,
   * and this states findings on it rather than creating a resource.
   */
  @RequirePermissions("result:enter")
  @Post(":id/micro-result")
  @HttpCode(HttpStatus.OK)
  save(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SaveMicroResultDto,
  ) {
    return this.micro.save(tenant, id, dto);
  }

  @RequirePermissions("result:enter", "result:submit")
  @Post(":id/micro-result/submit")
  @HttpCode(HttpStatus.OK)
  submit(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SubmitMicroResultDto,
  ) {
    return this.micro.submit(tenant, id, dto);
  }

  @RequirePermissions("result:verify")
  @Post(":id/micro-result/review")
  @HttpCode(HttpStatus.OK)
  review(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.micro.review(tenant, id);
  }

  @RequirePermissions("result:verify")
  @Post(":id/micro-result/verify")
  @HttpCode(HttpStatus.OK)
  verify(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.micro.verify(tenant, id);
  }

  @RequirePermissions("result:verify")
  @Post(":id/micro-result/reject")
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: RejectResultsDto,
  ) {
    return this.micro.reject(tenant, id, dto.reason);
  }

  /** An amendment is a finding stated afresh, so it takes submission's pair. */
  @RequirePermissions("result:enter", "result:submit")
  @Post(":id/micro-result/amend")
  @HttpCode(HttpStatus.OK)
  amend(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AmendMicroResultDto,
  ) {
    return this.micro.amend(tenant, id, dto);
  }
}

/**
 * Narrative result entry — histopathology and cytology
 * (docs/PHASES.md Phase 11.4, docs/API.md §17.2).
 *
 * The same shape as microbiology, one route wider: `apply-template` copies
 * a template's four sections into the draft. Copies, never references —
 * a result pointing at a template would change wording whenever somebody
 * edited it (docs/DATABASE.md §16.1).
 */
@Controller({ path: "order-items", version: "1" })
export class NarrativeController {
  constructor(private readonly narrative: NarrativeService) {}

  @RequirePermissions("result:read")
  @Get(":id/narrative-result")
  sheet(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.narrative.sheet(tenant, id);
  }

  @RequirePermissions("result:enter")
  @Post(":id/narrative-result")
  @HttpCode(HttpStatus.OK)
  save(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SaveNarrativeResultDto,
  ) {
    return this.narrative.save(tenant, id, dto);
  }

  @RequirePermissions("result:enter")
  @Post(":id/narrative-result/apply-template")
  @HttpCode(HttpStatus.OK)
  applyTemplate(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ApplyNarrativeTemplateDto,
  ) {
    return this.narrative.applyTemplate(tenant, id, dto);
  }

  @RequirePermissions("result:enter", "result:submit")
  @Post(":id/narrative-result/submit")
  @HttpCode(HttpStatus.OK)
  submit(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SubmitNarrativeResultDto,
  ) {
    return this.narrative.submit(tenant, id, dto);
  }

  @RequirePermissions("result:verify")
  @Post(":id/narrative-result/review")
  @HttpCode(HttpStatus.OK)
  review(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.narrative.review(tenant, id);
  }

  @RequirePermissions("result:verify")
  @Post(":id/narrative-result/verify")
  @HttpCode(HttpStatus.OK)
  verify(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.narrative.verify(tenant, id);
  }

  @RequirePermissions("result:verify")
  @Post(":id/narrative-result/reject")
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: RejectResultsDto,
  ) {
    return this.narrative.reject(tenant, id, dto.reason);
  }

  @RequirePermissions("result:enter", "result:submit")
  @Post(":id/narrative-result/amend")
  @HttpCode(HttpStatus.OK)
  amend(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AmendNarrativeResultDto,
  ) {
    return this.narrative.amend(tenant, id, dto);
  }
}
