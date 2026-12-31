import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from "@nestjs/common";

import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { ResultsService } from "./results.service.js";
import { WorklistService } from "./worklist.service.js";
import {
  AcknowledgeCriticalValueDto,
  AmendResultsDto,
  ChangeUnitDto,
  RejectResultsDto,
  SaveResultsDto,
  SubmitResultsDto,
} from "./dto/result.dto.js";
import { WorklistQueryDto } from "./dto/worklist.dto.js";

/**
 * Result entry, against one line of an order
 * (docs/PHASES.md Phase 11.2, docs/API.md §17).
 *
 * The entry screen's unit is the **ordered test**, not the parameter: a
 * lipid profile is entered, checked and submitted as one sheet, and
 * submitting its parameters one at a time would let a panel be half
 * reported. So the routes hang off `order-items`, which is the row that
 * carries "this patient was asked for this test".
 *
 * Reading a sheet is allowed even when entry is not. A technician needs to
 * see *why* a screen is closed to them — "the specimen has not arrived" is
 * an answer, an empty page is not — so `blockedReason` comes back on the
 * payload rather than as an error.
 *
 * Submission declares **both** `result:enter` and `result:submit`, because
 * the route may carry the values being submitted; a caller holding only one
 * of the two cannot use it. They are separate codes because they are
 * separate grants, and Phase 11.5 adds a third for the person who verifies
 * — never the person who entered.
 *
 * Results are branch-owned through their order, so every route here
 * enforces both axes: the tenant through `TenantScopedRepository`, the
 * branch through the caller's `authorizedBranchIds`.
 */
@Controller({ path: "order-items", version: "1" })
export class ResultEntryController {
  constructor(private readonly results: ResultsService) {}

  @RequirePermissions("result:read")
  @Get(":id/results")
  entrySheet(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.results.entrySheet(tenant, id);
  }

  /**
   * Save what has been keyed in so far.
   *
   * 200 rather than 201: the sheet already exists as a consequence of the
   * order, and this states values on it rather than creating a resource.
   */
  @RequirePermissions("result:enter")
  @Post(":id/results")
  @HttpCode(HttpStatus.OK)
  saveDraft(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SaveResultsDto,
  ) {
    return this.results.saveDraft(tenant, id, dto);
  }

  /**
   * Enter one parameter in another unit, for every patient from now on.
   *
   * It changes the test and not this sheet, and `result:enter` is enough for it
   * all the same: a laboratory reports in one unit, and the person who sees
   * that it is the wrong one is the person typing.
   */
  @RequirePermissions("result:enter")
  @Post(":id/results/unit")
  @HttpCode(HttpStatus.OK)
  changeUnit(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ChangeUnitDto,
  ) {
    return this.results.changeUnit(tenant, id, dto);
  }

  @RequirePermissions("result:enter", "result:submit")
  @Post(":id/results/submit")
  @HttpCode(HttpStatus.OK)
  submit(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SubmitResultsDto,
  ) {
    return this.results.submit(tenant, id, dto);
  }

  /**
   * Take the sheet up for review.
   *
   * `result:verify` alone: taking a panel up is the verifier's act, and
   * nothing on the request states a value.
   */
  @RequirePermissions("result:verify")
  @Post(":id/results/review")
  @HttpCode(HttpStatus.OK)
  review(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.results.review(tenant, id);
  }

  /**
   * Sign the sheet off.
   *
   * Takes no body. Who verified is the authenticated user, and whether
   * *this* user may is a rule about which user it is — not something a
   * payload can assert.
   */
  @RequirePermissions("result:verify")
  @Post(":id/results/verify")
  @HttpCode(HttpStatus.OK)
  verify(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.results.verify(tenant, id);
  }

  /** Send the sheet back to the bench, with a reason. */
  @RequirePermissions("result:verify")
  @Post(":id/results/reject")
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: RejectResultsDto,
  ) {
    return this.results.reject(tenant, id, dto);
  }

  /**
   * Correct a verified result as a new version.
   *
   * `result:enter` **and** `result:submit`, the same pair submission
   * takes, because that is what an amendment is: a value stated afresh. It
   * lands in `SUBMITTED` and needs verifying again, by somebody other than
   * whoever amended it — or, where `REQUIRE_RESULT_VERIFICATION` is off, is
   * signed in the amender's name as it is stated, exactly as a first
   * submission would be.
   */
  @RequirePermissions("result:enter", "result:submit")
  @Post(":id/results/amend")
  @HttpCode(HttpStatus.OK)
  amend(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AmendResultsDto,
  ) {
    return this.results.amend(tenant, id, dto);
  }
}

/**
 * The department worklist (docs/PHASES.md Phase 11.5, docs/API.md §17).
 *
 * A resource of its own rather than a filter on `/order-items`, because
 * what it lists is not "order lines" but *work the laboratory can do now*
 * — received specimens with reporting outstanding — and the two would
 * need different defaults, different ordering and different joins under
 * one name.
 *
 * `result:read` alone. Both the bench and the verification queue open on
 * it, and a technician who may read results may see what is waiting; the
 * actions on each row declare their own codes.
 */
@Controller({ path: "worklist", version: "1" })
export class WorklistController {
  constructor(private readonly worklist: WorklistService) {}

  @RequirePermissions("result:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: WorklistQueryDto) {
    const { rows, meta } = await this.worklist.list(tenant, query);
    return withMeta(rows, meta);
  }
}

/**
 * One result, and the critical-value calls made about it.
 *
 * `acknowledge` takes `result:enter` rather than a code of its own: Phase 11
 * adds no permission codes, and the person who telephones a clinician about
 * a panic value is the person who found it at the bench.
 */
@Controller({ path: "results", version: "1" })
export class ResultsController {
  constructor(private readonly results: ResultsService) {}

  @RequirePermissions("result:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.results.findOne(tenant, id);
  }

  @RequirePermissions("result:enter")
  @Post(":id/acknowledge")
  @HttpCode(HttpStatus.OK)
  acknowledge(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AcknowledgeCriticalValueDto,
  ) {
    return this.results.acknowledgeCritical(tenant, id, dto);
  }
}

/**
 * Every result on one order.
 *
 * A second controller rather than a route on `OrdersController`, because the
 * permission is the result's and not the order's — the same reason
 * `/orders/:id/samples` lives in the samples module and
 * `/invoices/:id/payments` takes `payment:read`.
 */
@Controller({ path: "orders", version: "1" })
export class OrderResultsController {
  constructor(private readonly results: ResultsService) {}

  @RequirePermissions("result:read")
  @Get(":id/results")
  listForOrder(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.results.listForOrder(tenant, id);
  }
}
