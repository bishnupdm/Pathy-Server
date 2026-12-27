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
  Res,
} from "@nestjs/common";
import type { Response } from "express";

import { HEAVY, RequestCost } from "../auth/decorators/request-cost.decorator.js";
import { withMeta } from "../common/http/api-response.js";
import { RequirePermissions } from "../roles/decorators/require-permissions.decorator.js";
import { CurrentTenant } from "../tenant/decorators/tenant.decorators.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { BillingService } from "./billing.service.js";
import { ReceiptService } from "./document/receipt.service.js";
import { BillService } from "./document/bill.service.js";
import {
  BillRenderQueryDto,
  CreateInvoiceDto,
  CreatePaymentDto,
  InvoiceQueryDto,
  PaymentQueryDto,
  VoidPaymentDto,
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
  constructor(
    private readonly billing: BillingService,
    private readonly bills: BillService,
  ) {}

  @RequirePermissions("billing:read")
  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query() query: InvoiceQueryDto) {
    const { rows, meta } = await this.billing.listInvoices(tenant, query);
    return withMeta(rows, meta);
  }

  /** Totals over the list's own filters. Declared before `:id`, which would
   * otherwise claim the path. */
  @RequirePermissions("billing:read")
  @Get("summary")
  summary(@CurrentTenant() tenant: TenantContext, @Query() query: InvoiceQueryDto) {
    return this.billing.summariseInvoices(tenant, query);
  }

  @RequirePermissions("billing:read")
  @Get("ageing")
  ageing(@CurrentTenant() tenant: TenantContext, @Query() query: InvoiceQueryDto) {
    return this.billing.ageing(tenant, query);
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

  /**
   * The bill document, as data
   * (docs/API.md §21, docs/UI_IMPLEMENTATION_PLAN.md §T.5).
   *
   * The same model the PDF is rendered from, as JSON — so the screen can
   * show the patient's copy without waiting for a browser to lay it out,
   * and so a failure in rendering can be told apart from a failure in
   * assembling. That is also what makes the preview and the paper one
   * document rather than two (§T.7 note 1).
   *
   * `billing:read` and nothing more: it says what is already on the invoice
   * screen, arranged for paper. The payment lines it carries are the
   * invoice's own `paid_amount` broken out, which that grant already
   * covers — a caller who may see the total may see what made it up.
   */
  @RequirePermissions("billing:read")
  @Get(":id/bill")
  bill(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.bills.document(tenant, id);
  }

  /**
   * The rendered bill.
   *
   * Bypasses the `{ data }` envelope: it answers with bytes. `inline` so a
   * browser shows it rather than downloading it — somebody at a counter is
   * about to press print.
   *
   * The headers are set on the response rather than declared on the route,
   * so a refusal is not labelled `application/pdf`. Never cached: the
   * figures move as payments are recorded, and a stale bill is one that
   * states a balance already settled.
   */
  @RequirePermissions("billing:read")
  @RequestCost(HEAVY)
  @Get(":id/bill.pdf")
  async billPdf(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() query: BillRenderQueryDto,
    @Res() response: Response,
  ) {
    const invoice = await this.billing.findInvoice(tenant, id);
    const pdf = await this.bills.pdfFor(tenant, id, query.pageSize);

    response
      .status(HttpStatus.OK)
      .setHeader("Content-Type", "application/pdf")
      .setHeader("Content-Length", String(pdf.length))
      .setHeader("Cache-Control", "no-store")
      .setHeader("Content-Disposition", `inline; filename="bill-${invoice.invoiceNumber}.pdf"`)
      .send(pdf);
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
  constructor(
    private readonly billing: BillingService,
    private readonly receipts: ReceiptService,
  ) {}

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
  void(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: VoidPaymentDto,
  ) {
    return this.billing.voidPayment(tenant, id, dto.reason);
  }

  /**
   * The receipt for one payment — the document model
   * (docs/UI_IMPLEMENTATION_PLAN.md §AD.6).
   *
   * Hangs off the **payment**, not the invoice, and that is the whole of
   * "do not generate a receipt for an unpaid invoice": there is no route
   * from an invoice to a receipt, so an unpaid one cannot produce a
   * document that says money was received.
   *
   * `payment:read` and nothing more: it states what is already on the
   * payment row, arranged for paper.
   */
  @RequirePermissions("payment:read")
  @Get(":id/receipt")
  receipt(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.receipts.document(tenant, id);
  }

  /**
   * The rendered receipt.
   *
   * Bypasses the `{ data }` envelope: it answers with bytes. The same
   * arrangement as `bill.pdf` — headers on the response so a refusal is not
   * labelled `application/pdf`, `inline` because somebody at a counter is
   * about to press print, and never cached.
   */
  @RequirePermissions("payment:read")
  @RequestCost(HEAVY)
  @Get(":id/receipt.pdf")
  async receiptPdf(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Res() response: Response,
  ) {
    const payment = await this.billing.findPayment(tenant, id);
    const pdf = await this.receipts.pdfFor(tenant, id);

    response
      .status(HttpStatus.OK)
      .setHeader("Content-Type", "application/pdf")
      .setHeader("Content-Length", String(pdf.length))
      .setHeader("Cache-Control", "no-store")
      .setHeader("Content-Disposition", `inline; filename="receipt-${payment.paymentNumber}.pdf"`)
      .send(pdf);
  }
}
