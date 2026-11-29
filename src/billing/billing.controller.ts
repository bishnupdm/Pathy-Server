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
import { BillingService } from "./billing.service.js";
import {
  CreateInvoiceDto,
  CreatePaymentDto,
  InvoiceQueryDto,
  PaymentQueryDto,
} from "./dto/billing.dto.js";

/**
 * Invoices (docs/DATABASE.md §21, docs/PHASES.md §15).
 *
 * An invoice hangs off an order and inherits its branch, so both axes of
 * isolation apply: the tenant through `TenantScopedRepository`, and the
 * branch through the caller's `authorizedBranchIds`
 * (docs/MULTI_TENANCY.md §11, §12).
 *
 * There is no `DELETE` and no `PATCH`. An invoice is withdrawn, not removed,
 * and its figures are never edited — a mis-billed invoice is cancelled and
 * a new one issued, which leaves a record of both rather than quietly
 * turning one into something it never was (docs/DATABASE.md §43).
 *
 * Cancellation takes `billing:create` rather than a permission of its own:
 * withdrawing an invoice you have just issued in error is part of issuing
 * them, and the catalogue's codes are contract — a new one would be a new
 * code plus a migration, granted to nobody until each laboratory edited its
 * roles.
 */
@Controller({ path: "invoices", version: "1" })
export class InvoicesController {
  constructor(private readonly billing: BillingService) {}

  @RequirePermissions("billing:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: InvoiceQueryDto) {
    const { rows, meta } = await this.billing.listInvoices(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("billing:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.billing.findInvoice(tenant, id);
  }

  /**
   * The payment history of one invoice (docs/PHASES.md §15).
   *
   * `payment:read`, not `billing:read`: seeing what is owed and seeing who
   * paid what, when and by which method are separate grants in the
   * catalogue, and the Branch Manager role holds both while a narrower role
   * may hold only the first.
   */
  @RequirePermissions("payment:read")
  @Get(":id/payments")
  async payments(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: PaymentQueryDto,
  ) {
    // The invoice is resolved first so an id from another laboratory — or
    // another branch — is a 404 here rather than an empty list, which would
    // otherwise confirm nothing either way.
    const invoice = await this.billing.findInvoice(tenant, id);
    const { rows, meta } = await this.billing.listPayments(tenant, {
      ...query,
      invoiceId: invoice.id,
    });
    return withMeta(rows, meta);
  }

  @RequirePermissions("billing:create")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreateInvoiceDto) {
    return this.billing.createInvoice(tenant, dto);
  }

  @RequirePermissions("billing:create")
  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.billing.cancelInvoice(tenant, id);
  }
}

/**
 * Payments (docs/DATABASE.md §22, docs/PHASES.md §15).
 *
 * Settlement is server-authoritative without exception: an offline client
 * may display a provisional balance but may not decide that an invoice has
 * been paid (docs/PRD.md §15, docs/PHASES.md §15). These routes therefore
 * have no offline counterpart.
 *
 * There is no `DELETE` and no `PATCH`. A payment is an event: it is recorded
 * once and thereafter only reversed, which leaves it visible in the
 * invoice's history instead of erasing it.
 *
 * Voiding takes `payment:refund` — the reversal grant the catalogue already
 * defines, held by the Accountant role and not by the Receptionist who
 * records payments at the counter.
 */
@Controller({ path: "payments", version: "1" })
export class PaymentsController {
  constructor(private readonly billing: BillingService) {}

  @RequirePermissions("payment:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: PaymentQueryDto) {
    const { rows, meta } = await this.billing.listPayments(tenant, query);
    return withMeta(rows, meta);
  }

  @RequirePermissions("payment:read")
  @Get(":id")
  findOne(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.billing.findPayment(tenant, id);
  }

  @RequirePermissions("payment:create")
  @Post()
  create(@CurrentTenant() tenant: TenantContext, @Body() dto: CreatePaymentDto) {
    return this.billing.recordPayment(tenant, dto);
  }

  @RequirePermissions("payment:refund")
  @Post(":id/void")
  @HttpCode(HttpStatus.OK)
  void(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.billing.voidPayment(tenant, id);
  }
}
