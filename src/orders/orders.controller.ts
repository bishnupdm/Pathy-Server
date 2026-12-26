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
import { OrdersService } from "./orders.service.js";
import {
  AddOrderItemsDto,
  CreateOrderDto,
  OrderQueryDto,
  SetOrderItemStatusDto,
  SetOrderStatusDto,
  UpdateOrderDto,
  UpdateOrderItemDto,
} from "./dto/order.dto.js";

/**
 * Orders (docs/DATABASE.md §19, §20, docs/PHASES.md §14).
 *
 * An order hangs off a visit and inherits its patient and branch, so both
 * axes of isolation apply: the tenant through `TenantScopedRepository`, and
 * the branch through the caller's `authorizedBranchIds`
 * (docs/MULTI_TENANCY.md §11, §12).
 *
 * There is no `DELETE`. An order is cancelled and a line within it is
 * cancelled; from Phase 10 samples will reference these rows, and a
 * laboratory's record of what was asked for outlives its interest in tidying
 * it (docs/DATABASE.md §43).
 *
 * Cancellation is a separate route from the other status changes because it
 * is a separate permission — `order:cancel` rather than `order:update`.
 */
@Controller({ path: "orders", version: "1" })
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @RequirePermissions("order:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: OrderQueryDto) {
    const { rows, meta } = await this.orders.list(tenant, query);
    return withMeta(rows, meta);
  }

  /** Counts per status, for the list's tab row. */
  @RequirePermissions("order:read")
  @Get("summary")
  summary(@CurrentTenant() tenant: TenantContext, @Query() query: OrderQueryDto) {
    return this.orders.summary(tenant, query);
  }

  /** What the listed orders are worth. Declared before `:id`. */
  @RequirePermissions("order:read", "billing:read", "business:read")
  @Get("money")
  money(@CurrentTenant() tenant: TenantContext, @Query() query: OrderQueryDto) {
    return this.orders.money(tenant, query);
  }

  @RequirePermissions("order:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.orders.findOne(tenant, id);
  }

  @RequirePermissions("order:create")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateOrderDto) {
    return this.orders.create(tenant, dto);
  }

  @RequirePermissions("order:update")
  @Patch(":id")
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrderDto,
  ) {
    return this.orders.update(tenant, id, dto);
  }

  @RequirePermissions("order:update")
  @Put(":id/status")
  setStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetOrderStatusDto,
  ) {
    return this.orders.setStatus(tenant, id, dto.status);
  }

  @RequirePermissions("order:cancel")
  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.orders.cancel(tenant, id);
  }

  @RequirePermissions("order:update")
  @Post(":id/items")
  addItems(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AddOrderItemsDto,
  ) {
    return this.orders.addItems(tenant, id, dto);
  }

  @RequirePermissions("order:update")
  @Patch(":id/items/:itemId")
  setItemDiscount(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("itemId", ParseUUIDPipe) itemId: string,
    @Body() dto: UpdateOrderItemDto,
  ) {
    return this.orders.setItemDiscount(tenant, id, itemId, dto.discount);
  }

  @RequirePermissions("order:update")
  @Put(":id/items/:itemId/status")
  setItemStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("itemId", ParseUUIDPipe) itemId: string,
    @Body() dto: SetOrderItemStatusDto,
  ) {
    return this.orders.setItemStatus(tenant, id, itemId, dto.status);
  }
}
