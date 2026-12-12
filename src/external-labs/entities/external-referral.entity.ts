import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity, MONEY_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { ReferralCostStatus, ReferralStatus } from "../../database/entities/status.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { Order } from "../../orders/entities/order.entity.js";
import { Patient } from "../../patients/entities/patient.entity.js";
import { Sample } from "../../samples/entities/sample.entity.js";
import { Visit } from "../../visits/entities/visit.entity.js";
import { ExternalLaboratory } from "./external-laboratory.entity.js";
import { ExternalTestMapping } from "./external-test-mapping.entity.js";

/**
 * One ordered test sent to an external laboratory
 * (docs/PHASES.md Phase 19).
 *
 * ## The unit is the ordered test
 *
 * One referral per `order_items` row, which is the same unit result entry
 * and verification use (`docs/API.md` §17). An order holding five tests can
 * therefore have four run here and one sent out, with two of its tests going
 * to two different laboratories, and nothing about the order has to know.
 *
 * A **partial unique index** allows at most one live referral per ordered
 * test — `WHERE status NOT IN ('REJECTED', 'CANCELLED')`. That is duplicate
 * submission prevented by the database rather than by a service remembering
 * to check, and it is expressible here, unlike the equivalent rule for
 * samples, because the predicate reads only this table's own status.
 *
 * ## It inherits; it does not accept
 *
 * Branch, order, patient and visit all come from the order line — the same
 * rule orders take from visits, invoices from orders, payments from invoices
 * and samples from orders. There is no request shape in which a caller
 * states which patient or which laboratory location a referral belongs to,
 * so there is nothing to forge.
 *
 * `patient_id` and `visit_id` are **stored** rather than derived on read,
 * for the reason `orders.patient_id` is: the referral lists and the overdue
 * queue filter on them directly and should not have to join through two
 * tables to do it.
 *
 * ## Its specimen is the one that was already drawn
 *
 * `sample_id` points at an existing `samples` row, reached through
 * `sample_items` — never a second specimen record for the same draw. The
 * composite key `(sample_id, order_item_id)` onto `sample_items` makes the
 * database refuse a referral whose specimen never carried its test, exactly
 * as it refuses such a result. There is no aliquot model in this system, so
 * a portion split off for dispatch is not separately tracked; that is a
 * recorded limitation rather than an oversight.
 *
 * ## What it snapshots, and why
 *
 * `external_test_name`, `external_test_code`, `quoted_cost` and
 * `turnaround_minutes` are copied from the mapping when the referral is
 * raised, and never read back from it. Renegotiating a rate or renaming a
 * test in the external catalogue must not rewrite what this referral was
 * quoted or promised (`docs/DATABASE.md` §43). `external_test_mapping_id`
 * is kept alongside so the arrangement can still be opened, and is nullable
 * so a referral survives the mapping being retired.
 *
 * ## Status is logistics; the clinical state lives on the result
 *
 * `status` says where the specimen and the paperwork are. Whether a finding
 * has been submitted, verified or released is `order_item_results`' answer
 * and is never copied here — see `REFERRAL_STATUSES` for why. `COMPLETED`
 * is set when the result reaches `VERIFIED`, read from that view.
 *
 * ## Money here is a payable, and it is not the patient's invoice
 *
 * `quoted_cost` and `actual_cost` are what this laboratory owes somebody
 * else. `patient_charge` is a **snapshot of `order_items.net_amount`** at
 * referral time, carried so a margin can be reported without joining back
 * to a line whose discount may since have changed — it is informational and
 * nothing bills from it. Nothing in this module writes to `invoices`,
 * `payments` or `order_items`: the patient already pays the catalogue price
 * through the order line, and `OrdersService.lockUninvoiced` would refuse a
 * second charge on an invoiced order in any case.
 *
 * Every one of the three is NUMERIC and arrives as a **string**. Nothing
 * parses one to `number` to add it up; the sums are computed in PostgreSQL
 * (`docs/DATABASE.md` §2).
 */
@Entity("external_referrals")
@Index("uq_external_referrals_tenant_number", ["tenantId", "referralNumber"], { unique: true })
@Index("ix_external_referrals_tenant", ["tenantId"])
@Index("ix_external_referrals_order", ["tenantId", "orderId"])
@Index("ix_external_referrals_order_item", ["tenantId", "orderItemId"])
@Index("ix_external_referrals_lab", ["tenantId", "externalLaboratoryId"])
@Index("ix_external_referrals_patient", ["tenantId", "patientId"])
@Index("ix_external_referrals_branch_status", ["tenantId", "branchId", "status"])
export class ExternalReferral extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  /** Inherited from the order. Never accepted from a client. */
  @Column({ name: "branch_id", type: "uuid" })
  branchId!: string;

  @ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "branch_id" })
  branch!: Branch;

  /** Server-assigned, unique within the tenant. What the laboratory quotes back. */
  @Column({ name: "referral_number", type: "varchar", length: 50 })
  referralNumber!: string;

  @Column({ name: "order_id", type: "uuid" })
  orderId!: string;

  /** `Relation<T>` for the reason given on `OrderItem.order`. */
  @ManyToOne(() => Order, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "order_id" })
  order!: Relation<Order>;

  @Column({ name: "order_item_id", type: "uuid" })
  orderItemId!: string;

  @ManyToOne(() => OrderItem, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "order_item_id" })
  orderItem!: Relation<OrderItem>;

  /** Inherited from the order, stored so the lists can filter on it. */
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

  @Column({ name: "external_laboratory_id", type: "uuid" })
  externalLaboratoryId!: string;

  @ManyToOne(() => ExternalLaboratory, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "external_laboratory_id" })
  externalLaboratory!: Relation<ExternalLaboratory>;

  /** The arrangement used. Nullable so a retired mapping does not orphan this. */
  @Column({ name: "external_test_mapping_id", type: "uuid", nullable: true })
  externalTestMappingId!: string | null;

  @ManyToOne(() => ExternalTestMapping, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "external_test_mapping_id" })
  externalTestMapping!: Relation<ExternalTestMapping> | null;

  /**
   * The specimen being sent.
   *
   * Null only while the referral is a `DRAFT`, and a CHECK constraint says
   * so: everything from `AWAITING_DISPATCH` onwards names a specimen,
   * because a laboratory cannot send what it does not hold.
   *
   * That constraint is also what keeps
   * `ResultLifecycleService.assertVerifiable` satisfied with no change to
   * it. The tube was received here before it went out, so
   * `samples.received_at` is set — and a rejection by the external
   * laboratory afterwards does not clear it, which is the distinction that
   * guard was written to make.
   *
   * A test configured as needing **no** specimen therefore cannot be
   * referred: `ReferralsService` refuses it rather than storing a row the
   * constraint would reject. That is a recorded limitation — reporting from
   * externally prepared material with nothing drawn here would need the
   * aliquot model this schema does not have.
   */
  @Column({ name: "sample_id", type: "uuid", nullable: true })
  sampleId!: string | null;

  @ManyToOne(() => Sample, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "sample_id" })
  sample!: Relation<Sample> | null;

  // ------------------------------------------------- the external catalogue,
  // snapshotted at referral time and never read back from the mapping.

  @Column({ name: "external_test_name", type: "varchar", length: 200 })
  externalTestName!: string;

  @Column({ name: "external_test_code", type: "varchar", length: 60, nullable: true })
  externalTestCode!: string | null;

  /** Minutes promised when this referral was raised. */
  @Column({ name: "turnaround_minutes", type: "integer", nullable: true })
  turnaroundMinutes!: number | null;

  // ----------------------------------------------------------- the lifecycle

  @Column({ name: "status", type: "varchar", length: 25, default: "DRAFT" })
  status!: ReferralStatus;

  @Column({ name: "requested_at", type: "timestamptz" })
  requestedAt!: Date;

  @Column({ name: "requested_by", type: "uuid", nullable: true })
  requestedBy!: string | null;

  /**
   * When the result is due — `requested_at` plus the promised turnaround.
   *
   * Computed and stored rather than derived on read, because the overdue
   * queue sorts and filters on it and a derived expression could not be
   * indexed. Null where no turnaround was promised, which is what makes a
   * referral to such a laboratory honestly *not overdue* rather than overdue
   * against a number nobody agreed.
   */
  @Column({ name: "expected_result_at", type: "timestamptz", nullable: true })
  expectedResultAt!: Date | null;

  /** Their number for this referral, once they have given us one. */
  @Column({ name: "external_reference_number", type: "varchar", length: 100, nullable: true })
  externalReferenceNumber!: string | null;

  @Column({ name: "dispatched_at", type: "timestamptz", nullable: true })
  dispatchedAt!: Date | null;

  @Column({ name: "acknowledged_at", type: "timestamptz", nullable: true })
  acknowledgedAt!: Date | null;

  @Column({ name: "result_received_at", type: "timestamptz", nullable: true })
  resultReceivedAt!: Date | null;

  @Column({ name: "result_received_by", type: "uuid", nullable: true })
  resultReceivedBy!: string | null;

  /** Why the external laboratory refused the specimen. Terminal. */
  @Column({ name: "rejection_reason", type: "text", nullable: true })
  rejectionReason!: string | null;

  @Column({ name: "notes", type: "text", nullable: true })
  notes!: string | null;

  // ---------------------------------------------------------------- the money

  /** Copied from the mapping. NUMERIC, a string, never arithmetic in JS. */
  @Column({ name: "quoted_cost", ...MONEY_COLUMN, default: 0 })
  quotedCost!: string;

  /** What they actually billed. Null until the invoice arrives. */
  @Column({ name: "actual_cost", ...MONEY_COLUMN, nullable: true })
  actualCost!: string | null;

  /**
   * `order_items.net_amount` as it stood when this referral was raised.
   *
   * Informational, for margin reporting. Nothing bills from it and nothing
   * recomputes it — the patient's invoice is the order's business.
   */
  @Column({ name: "patient_charge", ...MONEY_COLUMN, nullable: true })
  patientCharge!: string | null;

  @Column({ name: "cost_status", type: "varchar", length: 20, default: "PENDING" })
  costStatus!: ReferralCostStatus;

  @Column({ name: "external_invoice_number", type: "varchar", length: 100, nullable: true })
  externalInvoiceNumber!: string | null;

  @Column({ name: "cost_settled_at", type: "timestamptz", nullable: true })
  costSettledAt!: Date | null;

  @Column({ name: "cost_notes", type: "text", nullable: true })
  costNotes!: string | null;

  @Column(VERSION_COLUMN)
  version!: number;
}
