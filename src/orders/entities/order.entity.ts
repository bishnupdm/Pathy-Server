import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from "typeorm";

import { BaseEntity, MONEY_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { OrderPriority, OrderStatus } from "../../database/entities/status.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Patient } from "../../patients/entities/patient.entity.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";
import { Visit } from "../../visits/entities/visit.entity.js";
import { OrderItem } from "./order-item.entity.js";

/**
 * What a patient was asked to be tested for, on one visit
 * (docs/DATABASE.md §19).
 *
 * Branch-owned as well as tenant-owned (docs/MULTI_TENANCY.md §12), and the
 * branch is **inherited from the visit** rather than chosen: the order
 * happens wherever the attendance did. `patient_id` is likewise the visit's
 * patient. Both are stored rather than derived on read, because Phase 10's
 * sample worklists and Phase 15's dashboards filter on them directly and
 * should not have to join through the visit to do it.
 *
 * ## The three money columns are a snapshot, not a calculation
 *
 * `total_amount`, `discount_amount` and `net_amount` are maintained from the
 * order's items by the database, in NUMERIC, and are never recomputed from
 * master data afterwards. Repricing the catalogue tomorrow must not rewrite
 * what this order cost (docs/PHASES.md §14, docs/DATABASE.md §20, §43).
 *
 * They are `NUMERIC` and TypeORM returns them as **strings**. That is
 * deliberate: routing money through a JavaScript double is how a rounding
 * error gets into an invoice. Nothing in this codebase converts them to
 * `number` for arithmetic — the sums are computed in PostgreSQL.
 */
@Entity("orders")
@Index("uq_orders_tenant_branch_number", ["tenantId", "branchId", "orderNumber"], { unique: true })
@Index("ix_orders_tenant", ["tenantId"])
@Index("ix_orders_visit", ["tenantId", "visitId"])
@Index("ix_orders_patient", ["tenantId", "patientId"])
@Index("ix_orders_branch_created", ["tenantId", "branchId", "createdAt"])
export class Order extends BaseEntity {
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

  @Column({ name: "patient_id", type: "uuid" })
  patientId!: string;

  @ManyToOne(() => Patient, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "patient_id" })
  patient!: Patient;

  @Column({ name: "visit_id", type: "uuid" })
  visitId!: string;

  @ManyToOne(() => Visit, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "visit_id" })
  visit!: Visit;

  /** Server-assigned, unique within the branch. Never supplied by a client. */
  @Column({ name: "order_number", type: "varchar", length: 50 })
  orderNumber!: string;

  @Column({ name: "status", type: "varchar", length: 20, default: "CONFIRMED" })
  status!: OrderStatus;

  @Column({ name: "priority", type: "varchar", length: 20, default: "ROUTINE" })
  priority!: OrderPriority;

  /** Gross: the sum of the items' snapshotted prices. */
  @Column({ name: "total_amount", ...MONEY_COLUMN, default: 0 })
  totalAmount!: string;

  /** The sum of the items' discounts. */
  @Column({ name: "discount_amount", ...MONEY_COLUMN, default: 0 })
  discountAmount!: string;

  /** What is owed: `total_amount - discount_amount`. */
  @Column({ name: "net_amount", ...MONEY_COLUMN, default: 0 })
  netAmount!: string;

  @Column({ name: "created_by", type: "uuid", nullable: true })
  createdBy!: string | null;

  @Column(VERSION_COLUMN)
  version!: number;

  @OneToMany(() => OrderItem, (item) => item.order)
  items!: OrderItem[];
}
