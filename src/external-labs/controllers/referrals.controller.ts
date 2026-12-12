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
  Query,
} from "@nestjs/common";

import { withMeta } from "../../common/http/api-response.js";
import { RequirePermissions } from "../../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { ExternalTestMappingsService } from "../external-test-mappings.service.js";
import { ReferralsService } from "../referrals.service.js";
import {
  CreateReferralDto,
  ReferralFollowUpDto,
  ReferralQueryDto,
  ReferralReasonDto,
  UpdateReferralDto,
} from "../dto/referral.dto.js";

/**
 * External referrals (docs/API.md §22, docs/PHASES.md Phase 19).
 *
 * ## There is no `DELETE`
 *
 * A referral is cancelled, with a reason, and the row stays. The partial
 * unique index excludes cancelled referrals, so the test can be referred
 * somewhere else afterwards — which is the point — while the record of where
 * it was sent first survives. Deleting it would erase a specimen's
 * whereabouts from its own history.
 *
 * ## The lifecycle POSTs answer 200, not 201
 *
 * They act on a referral that already exists — the same shape
 * `POST /samples/:id/collect` uses. `POST /order-items/:id/referral` is the
 * one that creates something, and it is the one that answers 201.
 *
 * ## Status is moved only by the named routes
 *
 * `PATCH` changes what a referral *says* — their reference number, a note, a
 * revised date. It cannot move the status, because each transition has its
 * own permission, its own precondition and its own history row, and a
 * `PATCH` that could also set the status would be a second way to move one
 * that agreed with the first about nothing.
 */
@Controller({ path: "referrals", version: "1" })
export class ReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @RequirePermissions("referral:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: ReferralQueryDto) {
    const { rows, meta } = await this.referrals.list(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("referral:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.referrals.findOne(tenant, id);
  }

  @RequirePermissions("referral:read")
  @Get(":id/events")
  listEvents(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.referrals.listEvents(tenant, id);
  }

  @RequirePermissions("referral:update")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateReferralDto,
  ) {
    return this.referrals.update(tenant, id, dto);
  }

  /**
   * Commit a draft referral.
   *
   * `referral:create`, not `referral:update`: committing is the act of
   * deciding the test goes out, and the draft was only ever a note towards
   * it. This is also where the specimen requirement bites — a laboratory
   * cannot send what it does not hold.
   */
  @RequirePermissions("referral:create")
  @Post(":id/commit")
  @HttpCode(HttpStatus.OK)
  commit(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.referrals.commit(tenant, id);
  }

  @RequirePermissions("referral:cancel")
  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ReferralReasonDto,
  ) {
    return this.referrals.cancel(tenant, id, dto.reason);
  }

  /**
   * Record a telephone call or a stated delay.
   *
   * Appends to the referral's history and moves nothing, which is why it
   * answers with the history rather than the referral.
   */
  @RequirePermissions("referral:update")
  @Post(":id/follow-up")
  @HttpCode(HttpStatus.OK)
  followUp(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: ReferralFollowUpDto,
  ) {
    return this.referrals.recordFollowUp(tenant, id, dto);
  }
}

/**
 * Raising a referral, on the ordered test it is raised against.
 *
 * The unit is the `order_items` row, which is the same unit result entry and
 * verification use (`docs/API.md` §17) — so the route hangs here for the
 * same reason `/order-items/:id/results` does.
 */
@Controller({ path: "order-items", version: "1" })
export class OrderItemReferralController {
  constructor(private readonly referrals: ReferralsService) {}

  @RequirePermissions("referral:create")
  @Post(":id/referral")
  create(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateReferralDto,
  ) {
    return this.referrals.create(tenant, id, dto);
  }
}

/**
 * What one order has sent out.
 *
 * Sits under `orders` and takes `referral:read`, for the same reason
 * `/orders/:id/samples` takes `sample:read`: the permission follows the
 * resource being read, not the path it is reached by.
 */
@Controller({ path: "orders", version: "1" })
export class OrderReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @RequirePermissions("referral:read")
  @Get(":id/referrals")
  listForOrder(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.referrals.listForOrder(tenant, id);
  }
}

/**
 * Which external laboratories can perform one internal test.
 *
 * What the referral drawer opens on: active mappings at active laboratories
 * available at this branch, preferred first. `externallab:read` rather than
 * `referral:read`, because what is being read is the configuration.
 *
 * The branch is a required parameter rather than derived, because a test is
 * tenant-level configuration with no branch of its own — the caller knows
 * which order it is about to refer. It is intersected with the caller's
 * grant in the service, so naming a branch they cannot act in returns
 * nothing.
 */
@Controller({ path: "tests", version: "1" })
export class TestExternalOptionsController {
  constructor(private readonly mappings: ExternalTestMappingsService) {}

  @RequirePermissions("externallab:read")
  @Get(":id/external-options")
  options(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("branchId", ParseUUIDPipe) branchId: string,
  ) {
    return this.mappings.optionsForTest(tenant, id, branchId);
  }
}
