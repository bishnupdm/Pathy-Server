import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity, MONEY_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { InvoiceStatus } from "../../database/entities/status.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Order } from "../../orders/entities/order.entity.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
import { Payment } from "./payment.entity.js";

/**
 * What is owed for one order (docs/DATABASE.md §21).
 *
 * ## It inherits, it does not accept
 *
 * The branch comes from the order, exactly as the order's came from its
 * visit (docs/PHASES.md §14): billing happens wherever the work was ordered.
 * So do `subtotal` and the order's own line discounts — read out of the
 * `orders` row by the INSERT that creates this one, never sent by a client
 * and never recomputed afterwards. An invoice is a statement of what an
 * order cost on the day it was billed.
 *
 * There is no `invoice_items` table. The lines are the order's lines; a
 * second copy of them would be a second thing to keep in step, and
 * `order_items` is already a price snapshot that nothing can rewrite.
 *
 * ## Four of these six figures are not written by this application
 *
 * - `subtotal`, `discount` and `tax` are set once, by the statement that
 *   creates the invoice, from the order. They are never edited: correcting
 *   a mis-billed invoice means cancelling it and issuing another, which
 *   leaves a record of both.
 * - `total` and `balanceAmount` are **generated columns**. PostgreSQL
 *   computes them; the application cannot write them, so they cannot
 *   disagree with their inputs.
 * - `paidAmount` is maintained by a SQL `sum` over this invoice's completed
 *   payments, and `status` is recomputed from it in the same statement. A
 *   CHECK constraint refuses any row where status and money disagree.
 *
 * Every one is `NUMERIC` and arrives from TypeORM as a **string**. Nothing
 * in this codebase parses one to `number` to add it up — the arithmetic
 * happens in PostgreSQL (docs/DATABASE.md §2, docs/PHASES.md §15).
 */
@Entity("invoices")
@Index("uq_invoices_tenant_branch_number", ["tenantId", "branchId", "invoiceNumber"], {
  unique: true,
})
@Index("ix_invoices_tenant", ["tenantId"])
@Index("ix_invoices_branch_created", ["tenantId", "branchId", "createdAt"])
export class Invoice extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "branch_id", type: "uuid" })
  branchId!: string;

  @ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "branch_id" })
  branch!: Branch;

  @Column({ name: "order_id", type: "uuid" })
  orderId!: string;

  /** `Relation<Order>` for the reason given on `OrderItem.order`. */
  @ManyToOne(() => Order, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "order_id" })
  order!: Relation<Order>;

  /** Server-assigned, unique within the branch. Never supplied by a client. */
  @Column({ name: "invoice_number", type: "varchar", length: 50 })
  invoiceNumber!: string;

  /** Gross, copied from the order's `total_amount`. */
  @Column({ name: "subtotal", ...MONEY_COLUMN, default: 0 })
  subtotal!: string;

  /** The order's line discounts plus anything allowed at billing. */
  @Column({ name: "discount", ...MONEY_COLUMN, default: 0 })
  discount!: string;

  @Column({ name: "tax", ...MONEY_COLUMN, default: 0 })
  tax!: string;

  /**
   * `subtotal - discount + tax`, computed and stored by PostgreSQL.
   *
   * Declared un-writable so a stale value can never be sent: the database is
   * the only thing that sets it.
   */
  @Column({ name: "total", ...MONEY_COLUMN, insert: false, update: false })
  total!: string;

  /** Summed in SQL from this invoice's completed payments. */
  @Column({ name: "paid_amount", ...MONEY_COLUMN, default: 0 })
  paidAmount!: string;

  /** `total - paid_amount`, also generated. Never negative — see the migration. */
  @Column({ name: "balance_amount", ...MONEY_COLUMN, insert: false, update: false })
  balanceAmount!: string;

  @Column({ name: "status", type: "varchar", length: 20, default: "ISSUED" })
  status!: InvoiceStatus;

  @Column(VERSION_COLUMN)
  version!: number;

  /**
   * The document template version this was issued under
   * (docs/UI_IMPLEMENTATION_PLAN.md §AD.3).
   *
   * Stamped once, when the record is created, and never rewritten.
   * Re-rendering reads it, so editing a template later changes what new
   * documents look like and never what this one looked like — which is the
   * half of reproducibility that `bill.service.ts`'s "the figures cannot
   * change" argument does not cover.
   *
   * Nullable because every row written before templates existed has none.
   * A null renders under whatever applies now, which is exactly the
   * behaviour those rows have always had.
   */
  @Column({ name: "template_version_id", type: "uuid", nullable: true })
  templateVersionId!: string | null;

  @OneToMany(() => Payment, (payment) => payment.invoice)
  payments!: Payment[];
}
