import { DocumentTemplatesService } from "../documents/document-templates.service.js";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager, SelectQueryBuilder } from "typeorm";

import { SqlState, sqlStateOf } from "../common/db/sql-state.js";
import { ApiErrorCode } from "../common/http/api-error-code.js";
import { phoneDigits } from "../common/http/phone-digits.js";
import { paginatedMeta, paginationOf } from "../common/http/pagination.dto.js";
import type { Paginated } from "../common/http/pagination.dto.js";
import { NumberScope, NumberingService } from "../numbering/numbering.service.js";
import { Order } from "../orders/entities/order.entity.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantScopedRepository } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { Invoice } from "./entities/invoice.entity.js";
import { Payment } from "./entities/payment.entity.js";
import type {
  CreateInvoiceDto,
  CreatePaymentDto,
  InvoiceQueryDto,
  PaymentQueryDto,
  InvoiceAge,
} from "./dto/billing.dto.js";
import { INVOICE_AGES } from "./dto/billing.dto.js";

/** Whole days since it was raised, as the database counts them. */
const DAYS_OLD = "(current_date - CAST(invoice.createdAt AS date))";
const AGE_PREDICATE: Record<InvoiceAge, string> = {
  "0_7": `${DAYS_OLD} <= 7`,
  "8_30": `${DAYS_OLD} BETWEEN 8 AND 30`,
  "31_90": `${DAYS_OLD} BETWEEN 31 AND 90`,
  OVER_90: `${DAYS_OLD} > 90`,
};

export type InvoiceAgeing = Record<InvoiceAge, { count: number; due: string }>;

/** Totals over a filtered set of invoices. Amounts are decimal strings. */
export interface InvoiceSummary {
  count: number;
  billed: string;
  received: string;
  due: string;
}

/** The statuses an invoice holds while money is still owed. */
const OUTSTANDING: readonly string[] = ["ISSUED", "PARTIALLY_PAID"];

/** What the database refused about an invoice, in words. Anything else is returned as it came. */
export function invoiceRefusal(error: unknown): unknown {
  switch (sqlStateOf(error)) {
    case SqlState.UNIQUE_VIOLATION:
      return new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "This order has already been invoiced.",
      });
    // `ck_invoices_discount_within_subtotal` — the counter discount, added
    // to the order's own, came to more than was charged.
    case SqlState.CHECK_VIOLATION:
      return new BadRequestException({
        code: ApiErrorCode.VALIDATION_FAILED,
        message: "The total discount cannot exceed the amount charged for this order.",
      });
    default:
      return error;
  }
}

/**
 * Invoicing and payment (docs/PHASES.md §15, docs/DATABASE.md §21, §22).
 *
 * ## No money arithmetic happens here
 *
 * Phase 9 is a hard gate on financial calculation, and the way this file
 * passes it is by not calculating anything. Every figure it deals in is a
 * `NUMERIC` that TypeORM hands over as a **string**, and every operation on
 * one is expressed as SQL:
 *
 * - An invoice's `subtotal`, `discount` and `tax` are written by an
 *   `INSERT … SELECT` that reads the order row, so the addition of the
 *   counter discount to the order's line discounts happens in PostgreSQL.
 * - `total` and `balance_amount` are generated columns the application
 *   cannot write at all.
 * - `paid_amount` is a SQL `sum` over the invoice's completed payments, and
 *   `status` is recomputed from it in the same statement.
 *
 * Nothing is ever parsed to `number`. JavaScript has one numeric type and it
 * is a double, which cannot represent 0.1 — let alone total a column of
 * receipts without drift (docs/DATABASE.md §2).
 *
 * ## How concurrent payments stay consistent
 *
 * The phase's completion criterion is that "invoice and payment totals
 * remain consistent under concurrent requests" (docs/PHASES.md §15). Two
 * mechanisms, belt and braces:
 *
 * 1. **Every write path locks the invoice row first** with `SELECT … FOR
 *    UPDATE`, inside the transaction that records the payment. Without it,
 *    two simultaneous payments would each compute their `sum` from a
 *    snapshot taken before the other committed, and the second would
 *    overwrite `paid_amount` with a figure that omits the first — the
 *    classic lost update. The lock serialises them, and because READ
 *    COMMITTED takes a fresh snapshot per statement, the second transaction
 *    sums *after* the first has committed and therefore sees it.
 *
 * 2. **The database refuses an overpayment outright.**
 *    `ck_invoices_not_overpaid` means that even if the lock were somehow
 *    bypassed, a total that exceeds what is owed cannot be stored.
 *    `ck_invoices_status_matches_paid` likewise makes a status that
 *    disagrees with the money unstorable. Neither depends on this code being
 *    correct.
 *
 * ## Raw SQL
 *
 * Three statements here bypass `TenantScopedRepository`, for the same
 * reason `OrdersService.recalculateTotals` does: `INSERT … SELECT … FOR
 * UPDATE`, `UPDATE … FROM (subquery)` and `SELECT … FOR UPDATE` are not
 * things that wrapper expresses. The tenant is not thereby unscoped — it is bound into
 * every predicate, from the request's server-derived context, and is never
 * taken from a client (docs/MULTI_TENANCY.md §7).
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly numbering: NumberingService,
    private readonly templates: DocumentTemplatesService,
    private readonly dataSource: DataSource,
  ) {}

  // ---------------------------------------------------------------- invoices

  /**
   * A page of invoices, never wider than the caller's branch access.
   *
   * Invoices are branch-owned like the orders they bill, so the list is
   * confined to `authorizedBranchIds` before any filter the caller asked
   * for. An empty grant means no invoices — never all of them.
   */
  async listInvoices(context: TenantContext, query: InvoiceQueryDto): Promise<Paginated<Invoice>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    if (context.authorizedBranchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const builder = this.invoiceQuery(context);
    if (query.sort === "LARGEST_DUE") builder.orderBy("invoice.balanceAmount", "DESC");
    builder
      .addOrderBy("invoice.createdAt", query.sort === "OLDEST" ? "ASC" : "DESC")
      // Breaks a tie, so that no row appears on two pages.
      .addOrderBy("invoice.id", "DESC")
      .skip(skip)
      .take(take);

    this.applyInvoiceFilters(builder, query);

    const [rows, total] = await builder.getManyAndCount();

    return { rows, meta: paginatedMeta(page, pageSize, total) };
  }

  /**
   * What the listed invoices add up to: billed, received and still due.
   *
   * Takes the list's own filters through the same function, so the figures
   * describe exactly the rows beneath them — every page of them, not the one
   * on screen. A cancelled invoice is left out: nobody was billed for it and
   * nobody owes it.
   *
   * `received` is what has been received **against these invoices**, whenever
   * it came in. It is not the cash taken in the window, which is a question
   * about payments.
   *
   * Summed in SQL over NUMERIC and returned as strings, like every amount.
   */
  async summariseInvoices(context: TenantContext, query: InvoiceQueryDto): Promise<InvoiceSummary> {
    const empty: InvoiceSummary = { count: 0, billed: "0.00", received: "0.00", due: "0.00" };
    if (context.authorizedBranchIds.length === 0) return empty;

    const builder = this.invoiceQuery(context).andWhere("invoice.status <> 'CANCELLED'");
    this.applyInvoiceFilters(builder, query);

    const row = await builder
      .select("count(*)", "count")
      .addSelect("round(coalesce(sum(invoice.total), 0), 2)", "billed")
      .addSelect("round(coalesce(sum(invoice.paidAmount), 0), 2)", "received")
      .addSelect("round(coalesce(sum(invoice.balanceAmount), 0), 2)", "due")
      .getRawOne<{ count: string; billed: string; received: string; due: string }>();

    if (!row) return empty;
    return {
      count: Number(row.count),
      billed: row.billed,
      received: row.received,
      due: row.due,
    };
  }

  /**
   * What is still owed, by how long ago it was billed.
   *
   * The list's own filters except the age, which is what is being counted.
   */
  async ageing(context: TenantContext, query: InvoiceQueryDto): Promise<InvoiceAgeing> {
    const ages = Object.fromEntries(
      INVOICE_AGES.map((age) => [age, { count: 0, due: "0.00" }]),
    ) as InvoiceAgeing;
    if (context.authorizedBranchIds.length === 0) return ages;

    const builder = this.invoiceQuery(context);
    this.applyInvoiceFilters(builder, { ...query, age: undefined, status: "OUTSTANDING" });
    builder.select("1", "one");
    INVOICE_AGES.forEach((age, index) => {
      const only = `FILTER (WHERE ${AGE_PREDICATE[age]})`;
      builder
        .addSelect(`count(*) ${only}`, `count_${String(index)}`)
        .addSelect(
          `round(coalesce(sum(invoice.balanceAmount) ${only}, 0), 2)`,
          `due_${String(index)}`,
        );
    });

    const row = await builder.getRawOne<Record<string, string>>();
    INVOICE_AGES.forEach((age, index) => {
      ages[age] = {
        count: Number(row?.[`count_${String(index)}`] ?? 0),
        due: row?.[`due_${String(index)}`] ?? "0.00",
      };
    });
    return ages;
  }

  /**
   * One invoice, or 404.
   *
   * An invoice in a branch this membership may not act in reads as not found
   * rather than forbidden: a 403 would confirm it exists, turning an
   * authorisation error into a way to probe for valid identifiers
   * (docs/MULTI_TENANCY.md §11).
   */
  async findInvoice(context: TenantContext, id: string): Promise<Invoice> {
    const invoice = await this.invoiceQuery(context).andWhere("invoice.id = :id", { id }).getOne();

    if (!invoice) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
    }

    this.assertVisibleBranch(context, invoice.branchId);

    return invoice;
  }

  /**
   * Raise an invoice against an order.
   *
   * The branch and the money come from the order, never from the request
   * (docs/MULTI_TENANCY.md §7) — exactly as an order takes its patient and
   * branch from its visit. A cancelled order is not billable, and an order
   * that already has a live invoice is refused by a partial unique index
   * rather than by a check that could race.
   *
   * Everything is one transaction: allocating the invoice number and writing
   * the invoice. A failure at either point leaves no invoice and no gap in
   * the numbering.
   */
  async createInvoice(context: TenantContext, dto: CreateInvoiceDto): Promise<Invoice> {
    if (dto.id) {
      const existing = await this.repositories
        .for(Invoice, context)
        .findOne({ where: { id: dto.id } });
      if (existing) return this.findInvoice(context, existing.id);
    }

    const order = await this.repositories.for(Order, context).findByIdOrFail(dto.orderId);
    this.repositories.assertBranchAuthorized(context, order.branchId);

    if (order.status === "CANCELLED") {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message: "This order was cancelled and cannot be invoiced.",
      });
    }

    const created = await this.raise(context, dto, order.branchId);

    return this.findInvoice(context, created);
  }

  private async raise(
    context: TenantContext,
    dto: CreateInvoiceDto,
    branchId: string,
  ): Promise<string> {
    // The template in force **now**, resolved before the transaction opens.
    // Stamping it is what makes a bill reprinted six weeks later match the
    // paper the patient was handed: editing a template afterwards changes
    // what new invoices look like and nothing about this one
    // (docs/UI_IMPLEMENTATION_PLAN.md §AD.3).
    const templateVersionId = await this.templates.currentVersionId(context, branchId, "INVOICE");

    try {
      return await this.dataSource.transaction(async (manager) =>
        this.insertInvoice(manager, context, {
          ...dto,
          invoiceNumber: await this.nextNumber(manager, context, branchId),
          templateVersionId,
        }),
      );
    } catch (error) {
      throw invoiceRefusal(error);
    }
  }

  /** Invoice numbers are unique per branch (docs/DATABASE.md §21). */
  nextNumber(manager: EntityManager, context: TenantContext, branchId: string): Promise<string> {
    return this.numbering.next(manager, NumberScope.INVOICE, context.tenantId, branchId);
  }

  /**
   * Write the invoice, inside the caller's transaction.
   *
   * A refusal arrives as the database's own error; `invoiceRefusal` puts it in
   * words.
   */
  async insertInvoice(
    manager: EntityManager,
    context: TenantContext,
    invoice: CreateInvoiceDto & { invoiceNumber: string; templateVersionId: string },
  ): Promise<string> {
    /*
     * The invoice's money is read out of the `orders` row by this
     * statement rather than carried through JavaScript, so the one piece
     * of arithmetic involved — adding the counter discount to the
     * order's line discounts — is done by PostgreSQL in NUMERIC.
     *
     * It also makes the snapshot atomic: subtotal and discount come from
     * the order as it stands at this instant, not as some earlier read
     * reported it.
     *
     * `status` is computed by the same CASE the
     * `ck_invoices_status_matches_paid` constraint enforces, because a
     * zero-total invoice (a fully discounted order) is settled the
     * moment it is raised and must not be stored as `ISSUED`.
     *
     * `FOR UPDATE` locks the order row for the life of this transaction.
     * Without it, a request adding a test to the order could re-total it
     * between this SELECT and the commit, leaving the invoice stating a
     * figure the order no longer agrees with. `OrdersService` takes the
     * same lock before it writes lines, so the two serialise: whichever
     * goes second sees the other's work — either the invoice bills the
     * amended order, or the amendment is refused because the order is
     * now invoiced.
     *
     * The `WHERE` selects nothing if the order is not this tenant's, so
     * even reached directly this cannot bill across laboratories.
     */
    const rows = await manager.query<{ id: string }[]>(
      `INSERT INTO "invoices" (
         "id", "tenant_id", "branch_id", "order_id", "invoice_number",
         "subtotal", "discount", "tax", "paid_amount", "status", "version",
         "template_version_id"
       )
       SELECT coalesce($1::uuid, gen_random_uuid()),
              o."tenant_id",
              o."branch_id",
              o."id",
              $2,
              o."total_amount",
              o."discount_amount" + $3::numeric,
              $4::numeric,
              0,
              CASE
                WHEN o."total_amount" - (o."discount_amount" + $3::numeric) + $4::numeric <= 0
                  THEN 'PAID'
                ELSE 'ISSUED'
              END,
              1,
              $7::uuid
         FROM "orders" o
        WHERE o."id" = $5
          AND o."tenant_id" = $6
          FOR UPDATE
       RETURNING "id"`,
      [
        invoice.id ?? null,
        invoice.invoiceNumber,
        invoice.additionalDiscount ?? "0",
        invoice.tax ?? "0",
        invoice.orderId,
        context.tenantId,
        invoice.templateVersionId,
      ],
    );

    const id = rows[0]?.id;
    if (!id) {
      // The order vanished between the read above and this statement.
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "Record not found.",
      });
    }

    return id;
  }

  /**
   * Withdraw an invoice.
   *
   * Only while nothing has been paid against it: money that has changed
   * hands is not made to disappear by cancelling the document that recorded
   * it. Reverse the payments first, or issue a new invoice.
   *
   * Cancelling frees the order to be invoiced again — `uq_invoices_order` is
   * partial on `status <> 'CANCELLED'` — so a mis-billed invoice is
   * corrected by withdrawing it and issuing another, leaving a record of
   * both rather than editing one into something it never was.
   */
  async cancelInvoice(context: TenantContext, id: string): Promise<Invoice> {
    const invoice = await this.findInvoice(context, id);

    if (invoice.status === "CANCELLED") return invoice;

    if (!(await this.withdraw(this.repositories.for(Invoice, context), invoice))) {
      throw new ConflictException({
        code: ApiErrorCode.CONFLICT,
        message:
          "This invoice has payments recorded against it. " +
          "Void those payments before cancelling it.",
      });
    }

    return this.findInvoice(context, id);
  }

  /**
   * Cancel an invoice nothing has been paid on. False means money stands on it.
   *
   * `paid_amount = 0` is part of the predicate rather than a prior check, so the
   * refusal is decided by the database at the moment of the write. The
   * comparison is PostgreSQL's, between NUMERICs — nothing parses the amount
   * here to find out whether it is zero.
   */
  async withdraw(
    invoices: TenantScopedRepository<Invoice>,
    { id, version }: Pick<Invoice, "id" | "version">,
  ): Promise<boolean> {
    const result = await invoices.update(
      { id, paidAmount: "0" },
      { status: "CANCELLED" as const, version: version + 1 },
    );
    return result.affected !== 0;
  }

  // ---------------------------------------------------------------- payments

  /** A page of payments — the payment history (docs/PHASES.md §15). */
  async listPayments(context: TenantContext, query: PaymentQueryDto): Promise<Paginated<Payment>> {
    const { page, pageSize, skip, take } = paginationOf(query);

    if (context.authorizedBranchIds.length === 0) {
      return { rows: [], meta: paginatedMeta(page, pageSize, 0) };
    }

    const builder = this.repositories
      .for(Payment, context)
      .createQueryBuilder("payment")
      .leftJoinAndSelect("payment.invoice", "invoice")
      .leftJoinAndSelect("payment.branch", "branch")
      // Who took the money (§T.3 B-21). A plain `leftJoin` with an explicit
      // column list rather than `leftJoinAndSelect`: that one selects every
      // column of `users`, and `password_hash` is one of them. The two
      // columns named here are the two a receipt prints.
      .leftJoin("payment.createdByUser", "receivedBy")
      .addSelect(["receivedBy.id", "receivedBy.name"])
      .leftJoin("payment.voidedByUser", "voidedBy")
      .addSelect(["voidedBy.id", "voidedBy.name"])
      .andWhere("payment.branchId IN (:...authorizedBranches)", {
        authorizedBranches: context.authorizedBranchIds,
      })
      .orderBy("payment.paidAt", "DESC")
      .skip(skip)
      .take(take);

    if (query.branchId) {
      builder.andWhere("payment.branchId = :branchId", { branchId: query.branchId });
    }
    if (query.invoiceId) {
      builder.andWhere("payment.invoiceId = :invoiceId", { invoiceId: query.invoiceId });
    }
    if (query.method) builder.andWhere("payment.method = :method", { method: query.method });
    // Voided payments are part of the history and are shown by default: the
    // point of voiding rather than deleting is that the correction is
    // visible (docs/DATABASE.md §43).
    if (query.status && query.status !== "ALL") {
      builder.andWhere("payment.status = :status", { status: query.status });
    }
    if (query.from) builder.andWhere("payment.paidAt >= :from", { from: query.from });
    if (query.to) {
      builder.andWhere("payment.paidAt < (:to::date + interval '1 day')", { to: query.to });
    }
    if (query.search) {
      builder.andWhere(
        "(payment.paymentNumber ILIKE :search" +
          " OR payment.reference ILIKE :search" +
          " OR invoice.invoiceNumber ILIKE :search)",
        { search: `%${query.search}%` },
      );
    }

    const [rows, total] = await builder.getManyAndCount();

    return { rows, meta: paginatedMeta(page, pageSize, total) };
  }

  async findPayment(context: TenantContext, id: string): Promise<Payment> {
    const payment = await this.repositories
      .for(Payment, context)
      .createQueryBuilder("payment")
      .leftJoinAndSelect("payment.invoice", "invoice")
      .leftJoinAndSelect("payment.branch", "branch")
      // Who took the money (§T.3 B-21). A plain `leftJoin` with an explicit
      // column list rather than `leftJoinAndSelect`: that one selects every
      // column of `users`, and `password_hash` is one of them. The two
      // columns named here are the two a receipt prints.
      .leftJoin("payment.createdByUser", "receivedBy")
      .addSelect(["receivedBy.id", "receivedBy.name"])
      .leftJoin("payment.voidedByUser", "voidedBy")
      .addSelect(["voidedBy.id", "voidedBy.name"])
      .andWhere("payment.id = :id", { id })
      .getOne();

    if (!payment) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
    }

    this.assertVisibleBranch(context, payment.branchId);

    return payment;
  }

  /**
   * Record money received against an invoice.
   *
   * The branch is inherited from the invoice, and the receipt number is
   * assigned by the server without exception (docs/PRD.md §17). The whole
   * thing is one transaction which begins by locking the invoice row, so
   * concurrent payments against the same invoice are serialised by
   * PostgreSQL rather than by anything this code does.
   */
  async recordPayment(context: TenantContext, dto: CreatePaymentDto): Promise<Payment> {
    if (dto.id) {
      const existing = await this.repositories
        .for(Payment, context)
        .findOne({ where: { id: dto.id } });
      if (existing) return this.findPayment(context, existing.id);
    }

    // The receipt template in force **now**, resolved before the
    // transaction opens. Resolving it inside would open a second
    // connection while this request already holds the invoice's row lock —
    // `DocumentTemplatesService` runs its version write in a transaction of
    // its own, which does not join an outer one (the same reason
    // `insertInvoice` resolves its stamp up front).
    //
    // The branch is the invoice's and an invoice never changes branch, so
    // reading it before the lock cannot resolve the wrong laboratory's
    // template. An invoice that is not this tenant's is a 404 here, before
    // any money is touched.
    const invoice = await this.repositories.for(Invoice, context).findByIdOrFail(dto.invoiceId);

    const templateVersionId = await this.templates.currentVersionId(
      context,
      invoice.branchId,
      "RECEIPT",
    );

    const created = await this.settle(context, dto, templateVersionId);

    return this.findPayment(context, created);
  }

  private async settle(
    context: TenantContext,
    dto: CreatePaymentDto,
    templateVersionId: string,
  ): Promise<string> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const invoice = await this.lockInvoice(manager, context, dto.invoiceId);
        this.assertVisibleBranch(context, invoice.branch_id);

        if (invoice.status === "CANCELLED") {
          throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: "This invoice was cancelled. Issue a new one before taking payment.",
          });
        }
        if (invoice.status === "PAID") {
          throw new ConflictException({
            code: ApiErrorCode.CONFLICT,
            message: "This invoice is already settled in full.",
          });
        }

        const paymentNumber = await this.numbering.next(
          manager,
          NumberScope.PAYMENT,
          context.tenantId,
          // Receipt numbers are unique per branch, like invoice numbers.
          invoice.branch_id,
        );

        // `insert`, never `save`: with a client-supplied primary key `save`
        // would update whatever row already holds it, in any laboratory
        // (see `TenantScopedRepository.insert`).
        const payment = await this.repositories.inTransaction(Payment, context, manager).insert({
          ...(dto.id ? { id: dto.id } : {}),
          branchId: invoice.branch_id,
          invoiceId: invoice.id,
          paymentNumber,
          amount: dto.amount,
          method: dto.method,
          status: "COMPLETED" as const,
          reference: dto.reference ?? null,
          paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date(),
          createdBy: context.userId,
          // The receipt template in force when the money was taken. A
          // reprint six weeks later renders under this version rather than
          // under whatever the laboratory has since configured
          // (docs/UI_IMPLEMENTATION_PLAN.md §AD.3).
          templateVersionId,
        });

        await this.recalculateInvoice(manager, context, invoice.id);

        return payment.id;
      });
    } catch (error) {
      if (sqlStateOf(error) === SqlState.UNIQUE_VIOLATION) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message: "That payment identifier is already in use. Generate a new one and retry.",
        });
      }

      // `ck_invoices_not_overpaid`. This is the refusal that makes two
      // simultaneous payments safe: whichever commits second is rejected by
      // the database if together they would exceed what is owed, whatever
      // balance either request believed it saw.
      if (sqlStateOf(error) === SqlState.CHECK_VIOLATION) {
        throw new ConflictException({
          code: ApiErrorCode.CONFLICT,
          message:
            "That payment is more than the outstanding balance on this invoice. " +
            "Reload it and enter the amount still due.",
        });
      }

      throw error;
    }
  }

  /**
   * Reverse a payment recorded in error.
   *
   * The row stays and moves to `VOIDED`: it drops out of the invoice's
   * `paid_amount` but remains in its history, so the correction is visible
   * rather than silent. A payment is never edited and never deleted
   * (docs/DATABASE.md §43).
   *
   * Takes the same invoice lock as recording one, for the same reason — this
   * is the other statement that rewrites `paid_amount`.
   */
  async voidPayment(context: TenantContext, id: string, reason: string): Promise<Payment> {
    const payment = await this.findPayment(context, id);

    if (payment.status === "VOIDED") return payment;

    await this.dataSource.transaction(async (manager) => {
      await this.lockInvoice(manager, context, payment.invoiceId);

      await this.repositories
        .inTransaction(Payment, context, manager)
        // Only one that still stands: the first of two clicks keeps its
        // reason, and the second changes nothing.
        .update(
          { id, status: "COMPLETED" },
          {
            status: "VOIDED",
            voidReason: reason,
            voidedAt: new Date(),
            voidedBy: context.userId,
          },
        );

      await this.recalculateInvoice(manager, context, payment.invoiceId);
    });

    return this.findPayment(context, id);
  }

  // ------------------------------------------------------------- the money

  /**
   * Take the invoice's row lock, and read the few fields the caller needs.
   *
   * `SELECT … FOR UPDATE` held to the end of the transaction is what stops
   * the lost update described in this class's header: two payments arriving
   * together would otherwise each sum the payments table from a snapshot
   * predating the other's insert.
   *
   * Raw SQL because `TenantScopedRepository` does not express `FOR UPDATE`.
   * `tenant_id` is bound from the server-derived context, so a row belonging
   * to another laboratory is not found — and is reported as not found, never
   * as forbidden.
   */
  private async lockInvoice(
    manager: EntityManager,
    context: TenantContext,
    invoiceId: string,
  ): Promise<{ id: string; branch_id: string; status: string }> {
    const rows = await manager.query<{ id: string; branch_id: string; status: string }[]>(
      `SELECT "id", "branch_id", "status"
         FROM "invoices"
        WHERE "id" = $1
          AND "tenant_id" = $2
        FOR UPDATE`,
      [invoiceId, context.tenantId],
    );

    const invoice = rows[0];
    if (!invoice) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
    }

    return invoice;
  }

  /**
   * Re-derive an invoice's settlement from its payments, in the database.
   *
   * Every figure is NUMERIC and the sum is PostgreSQL's. Nothing is added up
   * in JavaScript, whose only numeric type is a double (docs/DATABASE.md §2,
   * docs/PHASES.md §15).
   *
   * Voided payments are excluded, which is what makes voiding a correction
   * rather than a note. `balance_amount` is not touched because it cannot be
   * — it is generated from these columns, so it updates itself and can never
   * disagree.
   *
   * `status` is recomputed by the same CASE that
   * `ck_invoices_status_matches_paid` enforces. Writing it here and checking
   * it there is deliberate duplication: the constraint is what guarantees
   * the invariant holds even if this statement were wrong.
   *
   * `version` **is** bumped, unlike `OrdersService.recalculateTotals`. An
   * order's totals are server-derived and no client sends them, so bumping
   * would only invalidate edits the caller is entitled to make. An invoice's
   * settlement is different: it is precisely the state a second operator
   * must not act on a stale view of.
   */
  private async recalculateInvoice(
    manager: EntityManager,
    context: TenantContext,
    invoiceId: string,
  ): Promise<void> {
    await manager.query(
      `UPDATE "invoices" AS i
          SET "paid_amount" = p.paid,
              "status"      = CASE
                                WHEN i."status" = 'CANCELLED' THEN 'CANCELLED'
                                WHEN p.paid >= i."subtotal" - i."discount" + i."tax" THEN 'PAID'
                                WHEN p.paid > 0 THEN 'PARTIALLY_PAID'
                                ELSE 'ISSUED'
                              END,
              "version"     = i."version" + 1,
              "updated_at"  = now()
         FROM (
           SELECT coalesce(sum("amount"), 0) AS paid
             FROM "payments"
            WHERE "invoice_id" = $1
              AND "tenant_id"  = $2
              AND "status"     = 'COMPLETED'
         ) AS p
        WHERE i."id" = $1
          AND i."tenant_id" = $2`,
      [invoiceId, context.tenantId],
    );
  }

  // --------------------------------------------------------------- plumbing

  /**
   * An invoice with the order it bills, the patient that order is for, and
   * the visit's referring doctor.
   *
   * The patient is joined in because every billing screen shows one: an
   * invoice number on its own tells a cashier nothing about who is standing
   * in front of them (docs/DESIGN.md §37).
   *
   * The doctor comes by way of `order.visit` rather than a column of its
   * own: "referred by" is a property of the visit, not of the order or the
   * invoice, exactly as `visits/page.tsx` already reads it. Left-joined
   * because a visit may name none.
   */
  private invoiceQuery(context: TenantContext): SelectQueryBuilder<Invoice> {
    return this.repositories
      .for(Invoice, context)
      .createQueryBuilder("invoice")
      .leftJoinAndSelect("invoice.order", "order")
      .leftJoinAndSelect("order.patient", "patient")
      .leftJoinAndSelect("order.visit", "visit")
      .leftJoinAndSelect("visit.doctor", "doctor")
      .leftJoinAndSelect("invoice.branch", "branch")
      .andWhere("invoice.branchId IN (:...authorizedBranches)", {
        authorizedBranches: context.authorizedBranchIds,
      });
  }

  /** What a caller asked to narrow by. Shared, so a total matches its list. */
  private applyInvoiceFilters(builder: SelectQueryBuilder<Invoice>, query: InvoiceQueryDto): void {
    // Asking for a branch outside the grant narrows the result to nothing
    // rather than widening it: the predicate above still stands.
    if (query.branchId) {
      builder.andWhere("invoice.branchId = :branchId", { branchId: query.branchId });
    }
    if (query.orderId) builder.andWhere("invoice.orderId = :orderId", { orderId: query.orderId });
    if (query.patientId) {
      builder.andWhere("order.patientId = :patientId", { patientId: query.patientId });
    }
    if (query.status === "OUTSTANDING") {
      builder.andWhere("invoice.status IN (:...outstanding)", { outstanding: OUTSTANDING });
    } else if (query.status && query.status !== "ALL") {
      builder.andWhere("invoice.status = :status", { status: query.status });
    }
    if (query.from) builder.andWhere("invoice.createdAt >= :from", { from: query.from });
    if (query.to) {
      // Inclusive of the whole closing day: `to` is a calendar date and the
      // column is an instant, so a plain `<=` would exclude that morning.
      builder.andWhere("invoice.createdAt < (:to::date + interval '1 day')", { to: query.to });
    }
    if (query.age) builder.andWhere(AGE_PREDICATE[query.age]);
    if (query.doctorId) {
      builder.andWhere("visit.doctorId = :doctorId", { doctorId: query.doctorId });
    }
    if (query.search) {
      const phone = phoneDigits(query.search);
      builder.andWhere(
        "(invoice.invoiceNumber ILIKE :search" +
          " OR order.orderNumber ILIKE :search" +
          " OR patient.patientCode ILIKE :search" +
          " OR patient.firstName ILIKE :search" +
          " OR patient.lastName ILIKE :search" +
          " OR (patient.firstName || ' ' || coalesce(patient.lastName, '')) ILIKE :search" +
          (phone ? " OR regexp_replace(patient.phone, '\\D', '', 'g') LIKE :phone" : "") +
          ")",
        {
          search: `%${query.search.trim().replace(/\s+/g, " ")}%`,
          ...(phone ? { phone: `%${phone}%` } : {}),
        },
      );
    }
  }

  /** Branch access is a second axis of authorisation, checked on every read. */
  private assertVisibleBranch(context: TenantContext, branchId: string): void {
    if (context.authorizedBranchIds.includes(branchId)) return;

    throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "Record not found." });
  }
}
