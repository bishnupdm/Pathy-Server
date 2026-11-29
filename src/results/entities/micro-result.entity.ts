import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { CultureResult, ResultStatus } from "../../database/entities/status.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { Sample } from "../../samples/entities/sample.entity.js";
import { MicroIsolate } from "./micro-isolate.entity.js";

/**
 * One culture, against one ordered test (docs/DATABASE.md §25.1,
 * docs/PHASES.md Phase 11.3).
 *
 * ## Why this is not `results`
 *
 * §17 says one lifecycle and three result shapes, and this is the second
 * of the three. A culture's value is not a number against a parameter: it
 * is whether anything grew, and if so which organisms, and how each of
 * them answered a panel of antibiotics. A `test_parameters` row cannot
 * express that grid and the phase says not to try.
 *
 * What it *does* share with `results` is the whole lifecycle — the same
 * five statuses, the same separation of duties, the same rule that a
 * verified value is superseded rather than edited — and that is shared as
 * code, in `ResultLifecycleService`, rather than by forcing two different
 * records into one table.
 *
 * ## One row per ordered test
 *
 * Where a quantitative test has a row per parameter, a culture has exactly
 * one row: the sheet *is* the result. A unique index on `order_item_id`
 * says so at the database, because two cultures on one specimen is how a
 * report comes to print contradictory findings.
 *
 * ## Where its fields come from
 *
 * Branch from the order; specimen through `sample_items`, resolved when
 * the row is first written and then stored — the same rule §25 states, for
 * the same reason: once a rejected specimen has a replacement,
 * `tests.sample_type_id` cannot say which tube a finding came from.
 */
@Entity("micro_results")
@Index("uq_micro_results_order_item", ["orderItemId"], { unique: true })
@Index("ix_micro_results_tenant", ["tenantId"])
export class MicroResult extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  /** Inherited from the order. Never accepted from a client. */
  @Column({ name: "branch_id", type: "uuid" })
  branchId!: string;

  @ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "branch_id" })
  branch!: Branch;

  @Column({ name: "order_item_id", type: "uuid" })
  orderItemId!: string;

  @ManyToOne(() => OrderItem, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "order_item_id" })
  orderItem!: Relation<OrderItem>;

  /** Null only for a test that needs no specimen (§25's rule, unchanged). */
  @Column({ name: "sample_id", type: "uuid", nullable: true })
  sampleId!: string | null;

  @ManyToOne(() => Sample, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "sample_id" })
  sample!: Relation<Sample> | null;

  /**
   * What the plate showed.
   *
   * Null is not a fourth value but the absence of a reading — nobody has
   * looked yet. A CHECK constraint refuses a submitted culture that still
   * says nothing, the same way `results` refuses a submitted value with no
   * number in it.
   */
  @Column({ name: "culture_result", type: "varchar", length: 20, nullable: true })
  cultureResult!: CultureResult | null;

  /**
   * How much grew — "10^5 CFU/mL", "significant growth".
   *
   * Text rather than NUMERIC: it is reported with its units and often as a
   * power of ten, and nothing computes with it.
   */
  @Column({ name: "colony_count", type: "varchar", length: 100, nullable: true })
  colonyCount!: string | null;

  /** The comment a culture report carries — plain text, never markup. */
  @Column({ name: "note", type: "text", nullable: true })
  note!: string | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "DRAFT" })
  status!: ResultStatus;

  @OneToMany(() => MicroIsolate, (isolate) => isolate.microResult)
  isolates!: Relation<MicroIsolate>[];

  /** Rewritten by an amendment — see the note on `Result.enteredBy`. */
  @Column({ name: "entered_by", type: "uuid", nullable: true })
  enteredBy!: string | null;

  /** A culture is never verified by whoever reported it (Phase 11.5). */
  @Column({ name: "verified_by", type: "uuid", nullable: true })
  verifiedBy!: string | null;

  /** The closing end of the turnaround time. Cleared with `verifiedBy`. */
  @Column({ name: "verified_at", type: "timestamptz", nullable: true })
  verifiedAt!: Date | null;

  /** The clinical version — bumped when the culture is stated or withdrawn. */
  @Column(VERSION_COLUMN)
  version!: number;
}
