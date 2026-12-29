import { Injectable } from "@nestjs/common";

import { FilesService } from "../../files/files.service.js";
import { Department } from "../../master-data/entities/department.entity.js";
import { Test } from "../../master-data/entities/test.entity.js";
import { Order } from "../../orders/entities/order.entity.js";
import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { TenantRepositoryFactory } from "../../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../../tenant/types/tenant-context.js";
import { Visit } from "../../visits/entities/visit.entity.js";
import { Invoice } from "../entities/invoice.entity.js";
import { Payment } from "../entities/payment.entity.js";
import { amountInWords } from "./amount-in-words.js";
import type { BillDepartmentTotal, BillDocument, BillLine, BillPayment } from "./bill-document.js";

/** What a payment method prints as. The browser's labels, server-side. */
const METHOD_LABEL: Record<string, string> = {
  CASH: "Cash",
  UPI: "UPI",
  CARD: "Card",
  BANK_TRANSFER: "Bank transfer",
  OTHER: "Other",
};

/**
 * Where a line with no department is counted.
 *
 * Two different absences, named differently rather than merged: a package
 * charge spans whatever its tests span and has no single department, while
 * an unassigned test is a configuration gap somebody should close. Folding
 * both into one row would hide the second.
 */
const PACKAGE_GROUP = "Packages";
const UNASSIGNED_GROUP = "Unassigned";

/**
 * Assemble the document a bill renders from
 * (docs/UI_IMPLEMENTATION_PLAN.md §T.5, register item B-18).
 *
 * ## Nothing here calculates money
 *
 * Every figure is a decimal string that arrived from PostgreSQL.
 * `invoices.total` and `balance_amount` are generated columns,
 * `paid_amount` is a SQL sum over completed payments, and
 * `order_items.net_amount` is generated. The **department totals are summed
 * by PostgreSQL too** — `departmentTotals` runs one `GROUP BY`, because a
 * per-department sum assembled by adding strings in a loop is exactly the
 * JavaScript money arithmetic `AGENTS.md` forbids.
 *
 * The amount in words is a transcription of those digits, not a
 * computation — see `amount-in-words.ts`.
 *
 * ## Everything is resolved before rendering
 *
 * Names, the age, the letterhead and the words are all settled here, so
 * `BillHtmlService` gets a flat model and cannot ask a question mid-page.
 * That is what makes a rendering reproducible from the model rather than
 * from the moment it ran — the rule Phase 12.1 set for reports and §T.5
 * carries over to this document because it, too, leaves the building.
 */
@Injectable()
export class BillDocumentService {
  constructor(
    private readonly repositories: TenantRepositoryFactory,
    private readonly files: FilesService,
  ) {}

  async forInvoice(context: TenantContext, invoiceId: string): Promise<BillDocument> {
    const invoice = await this.repositories
      .for(Invoice, context)
      .findByIdOrFail(invoiceId, { relations: { branch: true } });

    const order = await this.orderFor(context, invoice);

    // `findByIdOrFail` loaded it as a relation; reading it again would be a
    // second query for a row already in hand.
    const branch = invoice.branch;

    const [visit, payments, departments, letterhead] = await Promise.all([
      this.visitFor(context, order.visitId),
      this.paymentsFor(context, invoice.id),
      this.departmentTotals(context, invoice),
      branch.letterheadFileId === null
        ? Promise.resolve(null)
        : this.files.dataUri(context, branch.letterheadFileId),
    ]);

    return {
      branch: {
        // The entity accountable for the bill, falling back to what staff
        // call the place only when nobody has set the legal name — the
        // same rule the report document applies.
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
        age: ageAt(order.patient.dateOfBirth, invoice.createdAt),
        ageIsEstimated: order.patient.dobIsEstimated,
        phone: order.patient.phone,
      },
      bill: {
        number: invoice.invoiceNumber,
        raisedAt: invoice.createdAt,
        status: invoice.status,
      },
      order: {
        number: order.orderNumber,
        placedAt: order.createdAt,
        referringDoctor: visit?.doctor?.name ?? null,
        visitNumber: visit?.visitNumber ?? null,
      },
      lines: linesOf(order.items ?? []),
      departments,
      totals: {
        subtotal: invoice.subtotal,
        discount: invoice.discount,
        tax: invoice.tax,
        total: invoice.total,
        paid: invoice.paidAmount,
        balance: invoice.balanceAmount,
        totalInWords: amountInWords(invoice.total),
        paidInWords: amountInWords(invoice.paidAmount),
      },
      payments,
      generatedAt: new Date(),
      // A withdrawn bill still renders — somebody has to be able to see
      // what was withdrawn — and says so across the page rather than in a
      // line of small print a photocopy loses.
      watermark: invoice.status === "CANCELLED" ? "CANCELLED" : null,
    };
  }

  /**
   * The order and its lines, in the order the screen lists them.
   *
   * **Ordered explicitly, and ordered the same way `OrdersService.itemsQuery`
   * orders them**: by package, nulls first, then by test name. A `relations`
   * read returns rows in whatever order PostgreSQL finds them, which for a
   * document is a defect rather than an inconvenience — the same bill
   * printed twice would list its investigations differently, and the paper a
   * patient holds would not match the screen the cashier is reading.
   *
   * If that clause moves in `OrdersService`, it moves here too. §T.7 note 1
   * is this rule stated for the whole screen; this is the one query that has
   * to carry it.
   */
  private async orderFor(
    context: TenantContext,
    { id: invoiceId, orderId }: Pick<Invoice, "id" | "orderId">,
  ): Promise<Order> {
    const order = await this.repositories
      .for(Order, context)
      .createQueryBuilder("order")
      .leftJoinAndSelect("order.patient", "patient")
      .leftJoinAndSelect("order.items", "item", ON_THIS_BILL, { invoiceId })
      .leftJoinAndSelect("item.test", "test")
      .leftJoinAndSelect("item.package", "package")
      .andWhere("order.id = :orderId", { orderId })
      .orderBy("item.packageId", "ASC", "NULLS FIRST")
      .addOrderBy("test.name", "ASC", "NULLS FIRST")
      .getOne();

    // `findByIdOrFail`'s own 404 is what every other read of a missing
    // record raises, and a bill for an order that is not there is that case
    // rather than a special one.
    if (order === null) return this.repositories.for(Order, context).findByIdOrFail(orderId);

    return order;
  }

  /**
   * The visit, for the referring doctor it may name.
   *
   * Swallowed on failure: "referred by" is a courtesy on a bill, and an
   * unreadable visit must not stop a patient being handed what they paid
   * for. The field is then null, which the layout renders as unknown rather
   * than as "Self".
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

  /** Completed payments, oldest first — the order money came in. */
  private async paymentsFor(context: TenantContext, invoiceId: string): Promise<BillPayment[]> {
    const rows = await this.repositories
      .for(Payment, context)
      .createQueryBuilder("payment")
      // The same explicit column list as `BillingService`: selecting the
      // whole user row would put a password hash in the object a document
      // is rendered from.
      .leftJoin("payment.createdByUser", "receivedBy")
      .addSelect(["receivedBy.id", "receivedBy.name"])
      .andWhere("payment.invoiceId = :invoiceId", { invoiceId })
      .andWhere("payment.status = :status", { status: "COMPLETED" })
      .orderBy("payment.paidAt", "ASC")
      .getMany();

    return rows.map((payment) => ({
      number: payment.paymentNumber,
      amount: payment.amount,
      method: METHOD_LABEL[payment.method] ?? payment.method,
      reference: payment.reference,
      paidAt: payment.paidAt,
      receivedBy: payment.createdByUser?.name ?? null,
      voided: false,
    }));
  }

  /**
   * What each department's work came to — register item B-22.
   *
   * One `GROUP BY` in PostgreSQL. The alternative — reading the lines back
   * and totalling them per department in a loop — is money arithmetic in
   * JavaScript, which is forbidden for the reason `docs/DATABASE.md` §2
   * gives: these are NUMERIC values and a double cannot represent them.
   *
   * Raw SQL rather than a query builder because `TenantScopedRepository`
   * has no aggregate interface, so the tenant predicate is written
   * explicitly here and is not optional. Casts are spelled `CAST(x AS t)`:
   * TypeORM rewrites named parameters across a statement and mis-parses
   * `::` while doing it, which is why `DashboardService` spells them the
   * same way.
   */
  /**
   * What each department's work came to — register item B-22.
   *
   * One `GROUP BY` in PostgreSQL. The alternative — reading the lines back
   * and totalling them per department in a loop — is money arithmetic in
   * JavaScript, which is forbidden for the reason `docs/DATABASE.md` §2
   * gives: these are NUMERIC values and a double cannot represent them.
   *
   * Built on `createQueryBuilder` rather than raw SQL so the tenant
   * predicate is forced on by `TenantScopedRepository` and cannot be
   * dropped here. The two joined tables are tenant-owned, so each join
   * carries its own `tenant_id` term — the composite-key rule
   * (`docs/DATABASE.md` §40) applied to a read.
   *
   * Casts are spelled `CAST(x AS t)`, never `x::t`: TypeORM rewrites named
   * parameters across the whole statement and mis-parses `::` while doing
   * it, which is why `DashboardService` spells them the same way.
   */
  private async departmentTotals(
    context: TenantContext,
    { id: invoiceId, orderId }: Pick<Invoice, "id" | "orderId">,
  ): Promise<BillDepartmentTotal[]> {
    // A package charge carries the money for the tests beneath it, and
    // those tests carry none. Grouping on this keeps the two apart so a
    // department is not billed twice for one piece of work.
    const isPackageCharge = `("item"."package_id" IS NOT NULL AND "item"."test_id" IS NULL)`;

    const rows = await this.repositories
      .for(OrderItem, context)
      .createQueryBuilder("item")
      .leftJoin(
        Test,
        "test",
        `"test"."id" = "item"."test_id" AND "test"."tenant_id" = "item"."tenant_id"`,
      )
      .leftJoin(
        Department,
        "department",
        `"department"."id" = "test"."department_id" AND "department"."tenant_id" = "item"."tenant_id"`,
      )
      .select(`"department"."id"`, "departmentId")
      .addSelect(
        `COALESCE("department"."name", CASE WHEN ${isPackageCharge} THEN :packages ELSE :unassigned END)`,
        "name",
      )
      .addSelect(`CAST(SUM("item"."price") AS numeric(12,2))`, "price")
      .addSelect(`CAST(SUM("item"."discount") AS numeric(12,2))`, "discount")
      .addSelect(`CAST(SUM("item"."net_amount") AS numeric(12,2))`, "netAmount")
      .andWhere(`"item"."order_id" = :orderId`, { orderId })
      .andWhere(ON_THIS_BILL, { invoiceId })
      // A test contained in a package is printed on the bill but carries no
      // money of its own, so it contributes nothing to any sum.
      .andWhere(`NOT ("item"."package_id" IS NOT NULL AND "item"."test_id" IS NOT NULL)`)
      .setParameters({ packages: PACKAGE_GROUP, unassigned: UNASSIGNED_GROUP })
      .groupBy(`"department"."id"`)
      .addGroupBy(`"department"."name"`)
      .addGroupBy(isPackageCharge)
      .orderBy("2")
      .getRawMany<DepartmentRow>();

    // Every amount stays exactly the string PostgreSQL returned: NUMERIC
    // arrives from the driver as text and nothing here parses it.
    return rows.map((row) => ({
      departmentId: row.departmentId,
      name: row.name,
      price: row.price,
      discount: row.discount,
      netAmount: row.netAmount,
    }));
  }
}

/**
 * The lines this bill was raised for, whatever has happened to the case since.
 *
 * A case holds still while a bill stands on it, so those are the lines that
 * existed when the bill was raised and had not been taken off by then. Reading
 * the case as it is now would print tests on a cancelled bill that were only
 * added for the bill that replaced it.
 */
const ON_THIS_BILL = `EXISTS (
  SELECT 1 FROM "invoices" raised
   WHERE raised."id" = :invoiceId
     AND raised."tenant_id" = "item"."tenant_id"
     AND "item"."created_at" <= raised."created_at"
     AND ("item"."status" <> 'CANCELLED' OR "item"."updated_at" > raised."created_at"))`;

interface DepartmentRow {
  departmentId: string | null;
  name: string;
  price: string;
  discount: string;
  netAmount: string;
}

/**
 * The printed lines: package charges with their contained tests beneath,
 * then standalone tests.
 *
 * The same grouping the invoice screen uses, settled here so the paper and
 * the screen cannot drift. `serial` counts only lines that carry money — a
 * test printed under the package that paid for it is not a numbered item on
 * the bill.
 */
function linesOf(items: readonly OrderItem[]): BillLine[] {
  const charges = items.filter((item) => item.packageId !== null && item.testId === null);
  const standalone = items.filter((item) => item.testId !== null && item.packageId === null);

  const lines: BillLine[] = [];
  let serial = 0;

  for (const charge of charges) {
    serial += 1;
    lines.push(lineOf(charge, serial, false));

    for (const contained of items.filter(
      (item) => item.packageId === charge.packageId && item.testId !== null,
    )) {
      lines.push(lineOf(contained, serial, true));
    }
  }

  for (const item of standalone) {
    serial += 1;
    lines.push(lineOf(item, serial, false));
  }

  return lines;
}

function lineOf(item: OrderItem, serial: number, included: boolean): BillLine {
  return {
    serial,
    label: item.test?.name ?? item.package?.name ?? "—",
    isPackage: item.packageId !== null && item.testId === null,
    included,
    price: item.price,
    discount: item.discount,
    netAmount: item.netAmount,
    departmentName: null,
  };
}

/**
 * An age in whole units at a given moment.
 *
 * A copy of the report document's `ageAt` rather than an import: a bill is
 * not a clinical record and billing must not take a dependency on the
 * reports module to print a patient's age. Date arithmetic, not money —
 * the rule that forbids the latter has nothing to say about the former.
 */
export function ageAt(dateOfBirth: string | null, on: Date): string {
  if (dateOfBirth === null) return "—";

  const born = new Date(dateOfBirth);
  if (Number.isNaN(born.getTime())) return "—";

  let years = on.getFullYear() - born.getFullYear();
  let months = on.getMonth() - born.getMonth();
  if (on.getDate() < born.getDate()) months -= 1;
  if (months < 0) {
    years -= 1;
    months += 12;
  }

  if (years < 0) return "—";
  if (years > 0) return `${String(years)} y`;
  if (months > 0) return `${String(months)} m`;

  const days = Math.max(0, Math.floor((on.getTime() - born.getTime()) / 86_400_000));
  return `${String(days)} d`;
}
