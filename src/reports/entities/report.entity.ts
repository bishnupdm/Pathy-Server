import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { ReportStatus } from "../../database/entities/status.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Order } from "../../orders/entities/order.entity.js";
import { Patient } from "../../patients/entities/patient.entity.js";
import { ReportVersion } from "./report-version.entity.js";

/**
 * One laboratory report (docs/DATABASE.md §27, docs/PHASES.md Phase 12.2).
 *
 * ## One per order
 *
 * An order's results are one document. A second report for the same order
 * would mean two numbers a patient could quote for one set of findings, and
 * two things to amend when one of them turned out to be wrong — so a unique
 * index says one.
 *
 * ## The report is the identity; a version is what it said
 *
 * `report_number` never changes and neither does this row's id. What
 * changes is which version is current, and every previous one stays
 * retrievable with the PDF it was released as (§28).
 *
 * ## Where its fields come from
 *
 * Branch and patient from the order, the same way an invoice takes its
 * branch from the order and a sample takes its own. There is no request
 * shape in which a caller states which laboratory or which patient a report
 * belongs to.
 */
@Entity("reports")
@Index("uq_reports_order", ["orderId"], { unique: true })
@Index("uq_reports_tenant_branch_number", ["tenantId", "branchId", "reportNumber"], {
  unique: true,
})
@Index("ix_reports_tenant", ["tenantId"])
export class Report extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  /** Inherited from the order. Never accepted from a client. */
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

  @Column({ name: "order_id", type: "uuid" })
  orderId!: string;

  @ManyToOne(() => Order, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "order_id" })
  order!: Relation<Order>;

  /** `R2600123`, from the order's number. Unique per branch, as that is. */
  @Column({ name: "report_number", type: "varchar", length: 50 })
  reportNumber!: string;

  @Column({ name: "status", type: "varchar", length: 20, default: "GENERATED" })
  status!: ReportStatus;

  /**
   * The version that stands now.
   *
   * Stored rather than derived from `max(version_number)`, because that
   * would make the hottest question about a report a subquery — and would
   * let a half-written amendment look current.
   */
  @Column({ name: "current_version_id", type: "uuid", nullable: true })
  currentVersionId!: string | null;

  @ManyToOne(() => ReportVersion, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "current_version_id" })
  currentVersion!: Relation<ReportVersion> | null;

  /**
   * When the **current** version went to the patient, or null while it has
   * not.
   *
   * An amendment clears it, which is exactly the state `AMENDED` names: the
   * patient holds a document the laboratory has superseded. When each
   * earlier version was released is on the version itself.
   */
  @Column({ name: "released_at", type: "timestamptz", nullable: true })
  releasedAt!: Date | null;

  @OneToMany(() => ReportVersion, (version) => version.report)
  versions!: Relation<ReportVersion>[];
}
