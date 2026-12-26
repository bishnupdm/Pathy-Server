import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { Branch } from "../../branch/entities/branch.entity.js";
import { BaseEntity, MONEY_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
import type {
  ExpenseCategory,
  ExpenseStatus,
  PaymentMethod,
} from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
import { User } from "../../users/entities/user.entity.js";

/**
 * Money the laboratory paid out (docs/DATABASE.md §48).
 *
 * Never deleted: a mistake is corrected, and one that should not be there is
 * voided with a reason and leaves every total.
 */
@Entity("expenses")
@Index("ix_expenses_branch_date", ["tenantId", "branchId", "expenseDate"])
export class Expense extends BaseEntity {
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

  /** The day it was paid, which is a calendar date and not an instant. */
  @Column({ name: "expense_date", type: "date" })
  expenseDate!: string;

  @Column({ name: "category", type: "varchar", length: 30 })
  category!: ExpenseCategory;

  @Column({ name: "amount", ...MONEY_COLUMN })
  amount!: string;

  @Column({ name: "method", type: "varchar", length: 20 })
  method!: PaymentMethod;

  @Column({ name: "paid_to", type: "varchar", length: 200, nullable: true })
  paidTo!: string | null;

  @Column({ name: "reference", type: "varchar", length: 100, nullable: true })
  reference!: string | null;

  @Column({ name: "note", type: "varchar", length: 500, nullable: true })
  note!: string | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "RECORDED" })
  status!: ExpenseStatus;

  @Column({ name: "void_reason", type: "varchar", length: 300, nullable: true })
  voidReason!: string | null;

  @Column({ name: "voided_at", type: "timestamptz", nullable: true })
  voidedAt!: Date | null;

  @Column({ name: "voided_by", type: "uuid", nullable: true })
  voidedBy!: string | null;

  @Column({ name: "created_by", type: "uuid", nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "created_by" })
  createdByUser!: User | null;

  @Column({ name: "updated_by", type: "uuid", nullable: true })
  updatedBy!: string | null;

  @Column(VERSION_COLUMN)
  version!: number;
}
