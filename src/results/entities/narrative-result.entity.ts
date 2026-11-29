import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { ResultStatus } from "../../database/entities/status.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { Sample } from "../../samples/entities/sample.entity.js";

/**
 * A histopathology or cytology report, against one ordered test
 * (docs/DATABASE.md §25.2, docs/PHASES.md Phase 11.4).
 *
 * The third of §17's three result shapes, and the simplest: four sections
 * of prose, matching `narrative_templates` field for field (§16.1) so a
 * template drops in with no mapping step.
 *
 * ## Plain text, deliberately
 *
 * Stored as text with explicit paragraph breaks — **not** a rich-text
 * document. A released report has to render identically years later, and an
 * editor's markup is not a stable format to promise that against: the
 * editor is replaced, its serialisation changes, and a report that rendered
 * correctly in 2026 renders as angle brackets in 2031.
 *
 * ## A template is copied, never referenced
 *
 * Applying one fills these four columns with its text and then forgets
 * where the text came from. There is deliberately no `narrative_template_id`
 * here: a result pointing at a template row would change wording whenever
 * somebody edited the template, which is exactly what §16.1 exists to
 * prevent.
 *
 * ## Why the impression is the one required section
 *
 * It is the diagnosis. A submitted narrative without one says nothing a
 * clinician can act on, and a CHECK constraint refuses it. The other three
 * are genuinely optional — a cytology report with no gross description is
 * ordinary.
 */
@Entity("narrative_results")
@Index("uq_narrative_results_order_item", ["orderItemId"], { unique: true })
@Index("ix_narrative_results_tenant", ["tenantId"])
export class NarrativeResult extends BaseEntity {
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

  /** Resolved through `sample_items` and then stored — §25's rule. */
  @Column({ name: "sample_id", type: "uuid", nullable: true })
  sampleId!: string | null;

  @ManyToOne(() => Sample, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "sample_id" })
  sample!: Relation<Sample> | null;

  @Column({ name: "gross_description", type: "text", nullable: true })
  grossDescription!: string | null;

  @Column({ name: "microscopy", type: "text", nullable: true })
  microscopy!: string | null;

  /** The diagnosis. Required before the report can be submitted. */
  @Column({ name: "impression", type: "text", nullable: true })
  impression!: string | null;

  @Column({ name: "note", type: "text", nullable: true })
  note!: string | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "DRAFT" })
  status!: ResultStatus;

  /** Rewritten by an amendment — see the note on `Result.enteredBy`. */
  @Column({ name: "entered_by", type: "uuid", nullable: true })
  enteredBy!: string | null;

  /** Never the person who wrote it (Phase 11.5). */
  @Column({ name: "verified_by", type: "uuid", nullable: true })
  verifiedBy!: string | null;

  @Column({ name: "verified_at", type: "timestamptz", nullable: true })
  verifiedAt!: Date | null;

  @Column(VERSION_COLUMN)
  version!: number;
}
