import { BadRequestException, Injectable } from "@nestjs/common";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { FilesService } from "../../files/files.service.js";
import { Order } from "../../orders/entities/order.entity.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { Visit } from "../../visits/entities/visit.entity.js";
import { Invoice } from "../entities/invoice.entity.js";
import { Payment } from "../entities/payment.entity.js";
import { amountInWords } from "./amount-in-words.js";
import { ageAt } from "./bill-document.service.js";
import type { ReceiptDocument } from "./receipt-document.js";

/** What a payment method prints as. The same labels the bill uses. */
const METHOD_LABEL: Record<string, string> = {
  CASH: "Cash",
  UPI: "UPI",
  CARD: "Card",
  BANK_TRANSFER: "Bank transfer",
  OTHER: "Other",
};

/**
 * Assemble the document a payment receipt renders from
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.6).
 *
 * ## It hangs off a payment, and that is the whole guarantee
 *
 * "Do not generate a receipt for an unpaid invoice" is true by
 * construction here: there is no route from an invoice to a receipt. A
 * receipt is produced from a `payments` row, and a `payments` row is money
 * that was recorded as received.
 *
 * ## Nothing here calculates money
 *
 * The two figures a receipt carries that no column holds — what had been
 * paid **before** this payment and what was owing **after** it — are summed
 * by PostgreSQL in one statement. Adding decimal strings in a loop is the
 * JavaScript money arithmetic `docs/DATABASE.md` §2 forbids, and a receipt
 * is the worst document to get it wrong on: a patient keeps it.
 *
 * ## A voided payment still has a receipt
 *
 * Stamped `VOID` across the page rather than refused. Somebody has to be
 * able to see what was reversed, and the same reasoning applies that makes
 * a cancelled invoice render with a watermark instead of a 404.
 */
@Injectable()
export class ReceiptDocumentService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly files: FilesService,
  ) {}

  async forPayment(context: TenantContext, paymentId: string): Promise<ReceiptDocument> {
    const payment = await this.repositories.for(Payment, context).findByIdOrFail(paymentId, {
      relations: { branch: true },
    });

    const invoice = await this.repositories.for(Invoice, context).findByIdOrFail(payment.invoiceId);

    const order = await this.repositories
      .for(Order, context)
      .findByIdOrFail(invoice.orderId, { relations: { patient: true } });

    const branch = payment.branch;

    const [visit, ledger, receivedBy, letterhead] = await Promise.all([
      this.visitFor(context, order.visitId),
      this.ledgerAround(context, payment),
      this.receivedBy(context, payment.id),
      branch.letterheadFileId === null
        ? Promise.resolve(null)
        : this.files.dataUri(context, branch.letterheadFileId),
    ]);

    return {
      branch: {
        name: branch.legalName ?? branch.name,
        address: branch.address,
        phone: branch.phone,
        email: branch.email,
        letterhead,
        footer: branch.reportFooter,
      },
      patient: {
        name: [order.patient.firstName, order.patient.lastName].filter(Boolean).join(" "),
        code: order.patient.patientCode,
        gender: order.patient.gender,
        age: ageAt(order.patient.dateOfBirth, payment.paidAt),
        ageIsEstimated: order.patient.dobIsEstimated,
        phone: order.patient.phone,
      },
      payment: {
        number: payment.paymentNumber,
        amount: payment.amount,
        method: METHOD_LABEL[payment.method] ?? payment.method,
        reference: payment.reference,
        paidAt: payment.paidAt,
        receivedBy,
        voided: payment.status === "VOIDED",
      },
      invoice: {
        number: invoice.invoiceNumber,
        raisedAt: invoice.createdAt,
        status: invoice.status,
        total: invoice.total,
        previouslyPaid: ledger.previouslyPaid,
        balanceAfter: ledger.balanceAfter,
      },
      order: {
        number: order.orderNumber,
        placedAt: order.createdAt,
        visitNumber: visit?.visitNumber ?? null,
        referringDoctor: visit?.doctor?.name ?? null,
      },
      amountInWords: amountInWords(payment.amount),
      generatedAt: new Date(),
      watermark: payment.status === "VOIDED" ? "VOID" : null,
    };
  }

  // ------------------------------------------------------------- internals

  /**
   * What stood before this payment, and what stood after it.
   *
   * Two sums, both computed by PostgreSQL. "Before" is every completed
   * payment that landed earlier — ordered by `paid_at` and broken by
   * `created_at` then `id`, because two payments can be recorded for the
   * same minute and a receipt has to put them in a stable order.
   *
   * A **voided** payment is excluded from both sums, exactly as
   * `invoices.paid_amount` excludes it, and its own receipt shows the
   * balance as it stood without it — which is correct, because the money
   * was returned.
   *
   * Built on `createQueryBuilder` rather than raw SQL so the tenant
   * predicate is forced on by `TenantScopedRepository` and cannot be
   * dropped here — the same choice `BillDocumentService.departmentTotals`
   * makes. Two round trips rather than one `WITH`, because the alternative
   * is subtracting decimal strings in JavaScript, and a receipt is the
   * worst document in this system to round.
   *
   * Casts are spelled `CAST(x AS t)`, never `x::t`: TypeORM rewrites named
   * parameters across the whole statement and mis-parses `::` while doing
   * it (`DashboardService` carries the same note).
   */
  private async ledgerAround(
    context: TenantContext,
    payment: Payment,
  ): Promise<{ previouslyPaid: string; balanceAfter: string }> {
    const earlier = await this.repositories
      .for(Payment, context)
      .createQueryBuilder("payment")
      .select("CAST(COALESCE(SUM(payment.amount), 0) AS text)", "paid")
      .andWhere("payment.invoiceId = :invoiceId", { invoiceId: payment.invoiceId })
      .andWhere("payment.status = :completed", { completed: "COMPLETED" })
      // A row comparison, so the three tie-breakers are one predicate
      // rather than three nested ORs that are easy to get subtly wrong.
      // Each parameter carries its own cast: inside a row constructor
      // PostgreSQL has no column to infer a bare parameter's type from.
      // `CAST(x AS t)`, never `x::t` — TypeORM rewrites named parameters
      // across the whole statement and mis-parses `::` while doing it.
      .andWhere(
        "(payment.paidAt, payment.createdAt, payment.id) < " +
          "(CAST(:paidAt AS timestamptz), CAST(:createdAt AS timestamptz), CAST(:paymentId AS uuid))",
        { paidAt: payment.paidAt, createdAt: payment.createdAt, paymentId: payment.id },
      )
      .getRawOne<{ paid: string }>();

    const previouslyPaid = earlier?.paid ?? "0";

    const after = await this.repositories
      .for(Invoice, context)
      .createQueryBuilder("invoice")
      .select(
        "CAST(GREATEST(invoice.total - CAST(:previous AS numeric) - CAST(:applied AS numeric), 0) AS text)",
        "balance",
      )
      .andWhere("invoice.id = :invoiceId")
      .setParameters({
        invoiceId: payment.invoiceId,
        previous: previouslyPaid,
        // A voided payment never reduced the balance, so it does not reduce
        // the figure its own receipt reports either.
        applied: payment.status === "VOIDED" ? "0" : payment.amount,
      })
      .getRawOne<{ balance: string }>();

    if (after === undefined) {
      throw new BadRequestException({
        code: ApiErrorCode.NOT_FOUND,
        message: "That payment's invoice could not be read.",
      });
    }

    return { previouslyPaid, balanceAfter: after.balance };
  }

  /**
   * Who took the money.
   *
   * An explicit column list rather than a relation: selecting the whole
   * user row would put a password hash in the object a document is rendered
   * from, which is the note `BillingService` already carries.
   */
  private async receivedBy(context: TenantContext, paymentId: string): Promise<string | null> {
    const row = await this.repositories
      .for(Payment, context)
      .createQueryBuilder("payment")
      .leftJoin("payment.createdByUser", "receivedBy")
      .addSelect(["receivedBy.id", "receivedBy.name"])
      .andWhere("payment.id = :paymentId", { paymentId })
      .getOne();

    return row?.createdByUser?.name ?? null;
  }

  /**
   * The visit, for the referring doctor it may name.
   *
   * Swallowed on failure, as the bill's is: "referred by" is a courtesy on
   * a receipt and an unreadable visit must not stop a patient being handed
   * proof of what they paid.
   */
  private async visitFor(context: TenantContext, visitId: string): Promise<Visit | null> {
    try {
      return await this.repositories
        .for(Visit, context)
        .findByIdOrFail(visitId, { relations: { doctor: true } });
    } catch {
      return null;
    }
  }
}
