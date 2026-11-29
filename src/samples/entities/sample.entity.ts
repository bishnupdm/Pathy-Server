import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { SampleStatus } from "../../database/entities/status.js";
import { Container } from "../../master-data/entities/container.entity.js";
import { SampleType } from "../../master-data/entities/sample-type.entity.js";
import { Order } from "../../orders/entities/order.entity.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { SampleItem } from "./sample-item.entity.js";

/**
 * A specimen drawn for an order (docs/DATABASE.md §23, docs/PHASES.md §16).
 *
 * ## Where its fields come from
 *
 * A sample inherits its branch and its order rather than accepting either —
 * the same rule orders take from visits, invoices from orders and payments
 * from invoices. There is no request shape in which a caller states which
 * laboratory location a sample belongs to, so there is nothing to forge.
 *
 * `sample_type_id` and `container_id` come from the tests the sample
 * carries, via `tests.sample_type_id` and `tests.container_id`. Samples are
 * planned from the order, never created by hand, which is why there is no
 * `sample:create` permission code: placing the order is what decides which
 * specimens are required.
 *
 * ## The barcode
 *
 * `barcode` is the sample's business identifier, issued by
 * `NumberingService` under the `SAMPLE` scope — server-assigned, like every
 * other business number (docs/PRD.md §17). It is unique per **tenant**
 * rather than per branch, because a sample drawn at a collection point is
 * routinely received at the processing laboratory and a scanner reads it
 * without knowing where it came from (docs/DATABASE.md §23).
 *
 * ## Rejection and recollection
 *
 * A rejected sample is never edited into a good one. It keeps its status,
 * its reason and its `sample_items`, and a fresh sample is drawn carrying
 * `replaces_sample_id` back to it. That is what makes "this test was run
 * twice because the first tube haemolysed" answerable a year later.
 */
@Entity("samples")
@Index("uq_samples_tenant_barcode", ["tenantId", "barcode"], { unique: true })
@Index("ix_samples_tenant", ["tenantId"])
@Index("ix_samples_order", ["tenantId", "orderId"])
export class Sample extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  /** Inherited from the order. Never accepted from a client. */
  @Column({ name: "branch_id", type: "uuid" })
  branchId!: string;

  @ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "branch_id" })
  branch!: Branch;

  @Column({ name: "order_id", type: "uuid" })
  orderId!: string;

  @ManyToOne(() => Order, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "order_id" })
  order!: Relation<Order>;

  @Column({ name: "sample_type_id", type: "uuid" })
  sampleTypeId!: string;

  @ManyToOne(() => SampleType, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "sample_type_id" })
  sampleType!: SampleType;

  /** Null when the tests on this sample name no container. */
  @Column({ name: "container_id", type: "uuid", nullable: true })
  containerId!: string | null;

  @ManyToOne(() => Container, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "container_id" })
  container!: Container | null;

  /** Server-assigned, unique within the tenant. What the label carries. */
  @Column({ name: "barcode", type: "varchar", length: 50 })
  barcode!: string;

  @Column({ name: "status", type: "varchar", length: 20, default: "PENDING" })
  status!: SampleStatus;

  /**
   * The three lifecycle timestamps of §23.
   *
   * They are not decoration: CHECK constraints tie each one to the status,
   * so a `COLLECTED` sample with no collection time cannot be stored.
   */
  @Column({ name: "collected_at", type: "timestamptz", nullable: true })
  collectedAt!: Date | null;

  @Column({ name: "received_at", type: "timestamptz", nullable: true })
  receivedAt!: Date | null;

  @Column({ name: "rejected_at", type: "timestamptz", nullable: true })
  rejectedAt!: Date | null;

  @Column({ name: "rejection_reason", type: "text", nullable: true })
  rejectionReason!: string | null;

  /**
   * The sample this one was drawn to replace, when it exists.
   *
   * Not in §23's column list; added because without it a recollection is
   * two unrelated samples that happen to share an order (see the migration).
   */
  @Column({ name: "replaces_sample_id", type: "uuid", nullable: true })
  replacesSampleId!: string | null;

  @ManyToOne(() => Sample, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "replaces_sample_id" })
  replaces!: Relation<Sample> | null;

  @Column({ name: "created_by", type: "uuid", nullable: true })
  createdBy!: string | null;

  @Column(VERSION_COLUMN)
  version!: number;

  @OneToMany(() => SampleItem, (item) => item.sample)
  items!: Relation<SampleItem>[];
}
