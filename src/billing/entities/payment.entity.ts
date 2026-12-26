import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity, MONEY_COLUMN } from "../../database/entities/columns.js";
import type { PaymentMethod, PaymentStatus } from "../../database/entities/status.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
import { User } from "../../users/entities/user.entity.js";
import { Invoice } from "./invoice.entity.js";

/**
 * Money received against an invoice (docs/DATABASE.md §22).
 *
 * ## An event, not a document
 *
 * This is the one entity in the system with no `version` column, and that is
 * deliberate rather than an omission: optimistic concurrency exists so a
 * client cannot overwrite an edit it never saw (docs/DATABASE.md §38), and
 * nothing here is ever edited. A payment is recorded once and is thereafter
 * only reversible — `status` moves to `VOIDED` and the row stays, out of the
 * invoice's `paid_amount` but still in its history.
 *
 * `payment_number` is the receipt number the patient is handed. It is
 * server-authoritative without exception (docs/PRD.md §17): an offline
 * device may mint this row's UUID, but never its receipt number.
 *
 * ## Online only
 *
 * Payment settlement is server-authoritative and is not an offline operation
 * (docs/PRD.md §8, §15, docs/PHASES.md §15). An offline client may show a
 * provisional balance; it may not decide that an invoice has been paid.
 *
 * `amount` is `NUMERIC` and arrives as a string. The invoice's `paid_amount`
 * is summed from these rows by PostgreSQL — nothing totals them in
 * JavaScript (docs/DATABASE.md §2).
 */
@Entity("payments")
@Index("uq_payments_tenant_branch_number", ["tenantId", "branchId", "paymentNumber"], {
  unique: true,
})
@Index("ix_payments_invoice", ["tenantId", "invoiceId"])
@Index("ix_payments_tenant", ["tenantId"])
@Index("ix_payments_branch_paid_at", ["tenantId", "branchId", "paidAt"])
export class Payment extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  /** Inherited from the invoice, never sent by a caller. */
  @Column({ name: "branch_id", type: "uuid" })
  branchId!: string;

  @ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "branch_id" })
  branch!: Branch;

  @Column({ name: "invoice_id", type: "uuid" })
  invoiceId!: string;

  /**
   * `Relation<Invoice>`, not `Invoice` — `Invoice` and `Payment` import each
   * other, and a bare class annotation emits an eager `design:type`
   * reference that throws while the other module is still initialising. See
   * the same note on `OrderItem.order`.
   */
  @ManyToOne(() => Invoice, (invoice) => invoice.payments, {
    onDelete: "RESTRICT",
    nullable: false,
  })
  @JoinColumn({ name: "invoice_id" })
  invoice!: Relation<Invoice>;

  /** The receipt number. Server-assigned, unique within the branch. */
  @Column({ name: "payment_number", type: "varchar", length: 50 })
  paymentNumber!: string;

  /** Strictly positive: a refund would be a different record, not a minus sign. */
  @Column({ name: "amount", ...MONEY_COLUMN })
  amount!: string;

  @Column({ name: "method", type: "varchar", length: 20 })
  method!: PaymentMethod;

  @Column({ name: "status", type: "varchar", length: 20, default: "COMPLETED" })
  status!: PaymentStatus;

  /** A UPI reference, a card approval code, a cheque number — free text. */
  @Column({ name: "reference", type: "varchar", length: 100, nullable: true })
  reference!: string | null;

  /**
   * When the money changed hands, which is not always when it was keyed in.
   *
   * Separate from `created_at` so a receipt written up the next morning
   * still reports the day the patient paid.
   */
  @Column({ name: "paid_at", type: "timestamptz" })
  paidAt!: Date;

  @Column({ name: "created_by", type: "uuid", nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "created_by" })
  createdByUser!: User | null;

  /**
   * Why it was cancelled, when, and by whom. Null on one that stands, and on
   * the few cancelled before the reason was asked for.
   */
  @Column({ name: "void_reason", type: "varchar", length: 300, nullable: true })
  voidReason!: string | null;

  @Column({ name: "voided_at", type: "timestamptz", nullable: true })
  voidedAt!: Date | null;

  @Column({ name: "voided_by", type: "uuid", nullable: true })
  voidedBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "voided_by" })
  voidedByUser!: User | null;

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
}
