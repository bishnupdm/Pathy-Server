import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity, MEASUREMENT_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { ResultFlag, ResultStatus } from "../../database/entities/status.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { ReferenceRange } from "../../master-data/entities/reference-range.entity.js";
import { TestParameter } from "../../master-data/entities/test-parameter.entity.js";
import { OrderItem } from "../../orders/entities/order-item.entity.js";
import { Sample } from "../../samples/entities/sample.entity.js";

/**
 * One measured value, against one parameter of one ordered test
 * (docs/DATABASE.md §25, docs/PHASES.md Phase 11.2).
 *
 * ## Where its fields come from
 *
 * A result inherits its branch from the order item's order, the same way an
 * order inherits from its visit, an invoice from its order and a sample
 * from its order. There is no request shape in which a caller states which
 * laboratory a result belongs to, so there is nothing to forge.
 *
 * Its **sample** is resolved through `sample_items` — the explicit
 * sample-to-test link — and then stored, because once a rejected specimen
 * has a replacement the sample cannot be re-derived from
 * `tests.sample_type_id` without ambiguity. A composite foreign key onto
 * `sample_items` makes the database refuse a result whose specimen never
 * carried its test.
 *
 * ## Why the value is two columns
 *
 * A parameter's `data_type` is `NUMERIC`, `TEXT`, `OPTION` or `BOOLEAN`.
 * Numeric values live in `valueNumeric` as NUMERIC and arrive as strings,
 * like every other NUMERIC in this system; everything else lives in
 * `valueText`. A CHECK constraint refuses both at once, and `value` on the
 * wire is whichever one is set (docs/DATABASE.md §25).
 *
 * Nothing converts `valueNumeric` to a JavaScript `number`. The flag, the
 * delta and every calculated parameter are computed by PostgreSQL over
 * NUMERIC, for the same reason money is (docs/DATABASE.md §2).
 *
 * ## Why the reference range is a pointer
 *
 * Templates are copied into a result because a template can be edited
 * (docs/DATABASE.md §16.1). A reference range is the opposite: it is
 * versioned and time-bounded, superseded by a new row and never edited
 * (§13), so the row this result was interpreted against still reads today
 * exactly as it did when the result was submitted. Pointing at it keeps one
 * fact in one place.
 */
@Entity("results")
@Index("uq_results_order_item_parameter", ["orderItemId", "testParameterId"], { unique: true })
@Index("ix_results_tenant", ["tenantId"])
@Index("ix_results_order_item", ["tenantId", "orderItemId"])
export class Result extends BaseEntity {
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

  @Column({ name: "test_parameter_id", type: "uuid" })
  testParameterId!: string;

  @ManyToOne(() => TestParameter, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "test_parameter_id" })
  testParameter!: TestParameter;

  /**
   * The specimen this value was measured on.
   *
   * Null only for a test that needs no specimen — `planForOrder` skips a
   * test whose `sample_type_id` is unset, so such a line never gets one.
   * The patient's age for reference-range selection is then taken from the
   * order date instead of the draw date.
   */
  @Column({ name: "sample_id", type: "uuid", nullable: true })
  sampleId!: string | null;

  @ManyToOne(() => Sample, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "sample_id" })
  sample!: Relation<Sample> | null;

  /** Set for a `NUMERIC` parameter. A string: never parsed to a double. */
  @Column({ name: "value_numeric", ...MEASUREMENT_COLUMN, nullable: true })
  valueNumeric!: string | null;

  /** Set for `TEXT`, `OPTION` and `BOOLEAN` parameters. */
  @Column({ name: "value_text", type: "text", nullable: true })
  valueText!: string | null;

  /** Snapshotted from the parameter at entry — a report prints this one. */
  @Column({ name: "unit", type: "varchar", length: 50, nullable: true })
  unit!: string | null;

  /**
   * How the value compared with its range, computed in SQL at submission.
   *
   * Null is the absence of an interpretation rather than a fifth value: a
   * text result, or a numeric one with no range configured for this
   * patient's sex and age.
   */
  @Column({ name: "flag", type: "varchar", length: 20, nullable: true })
  flag!: ResultFlag | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "DRAFT" })
  status!: ResultStatus;

  /** The range in force for this patient on the day the specimen was taken. */
  @Column({ name: "reference_range_id", type: "uuid", nullable: true })
  referenceRangeId!: string | null;

  @ManyToOne(() => ReferenceRange, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "reference_range_id" })
  referenceRange!: ReferenceRange | null;

  /**
   * The delta check (docs/PHASES.md Phase 11.2).
   *
   * The patient's previous value for this same parameter, and how far this
   * one moved from it as a percentage — both settled in SQL at submission,
   * so what a verifier sees is the comparison that was actually made rather
   * than one recomputed against whatever the history says later.
   *
   * It is **a flag for a human to look at, never a refusal**. A doubled
   * creatinine is exactly the result a laboratory must report, not one it
   * may decline.
   */
  @Column({ name: "previous_result_id", type: "uuid", nullable: true })
  previousResultId!: string | null;

  @ManyToOne(() => Result, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "previous_result_id" })
  previousResult!: Relation<Result> | null;

  /**
   * Unconstrained NUMERIC on purpose. A value moving off a near-zero
   * previous one produces an enormous percentage, and a precision that
   * overflowed would raise mid-submission — turning a diagnostic aid into
   * a reason the result cannot be filed.
   */
  @Column({ name: "delta_percent", type: "numeric", nullable: true })
  deltaPercent!: string | null;

  /**
   * Who stated this value.
   *
   * Rewritten by an amendment, because an amendment is a fresh statement
   * by whoever made it — which is also what re-applies the separation of
   * duties to the new value rather than to the original one.
   */
  @Column({ name: "entered_by", type: "uuid", nullable: true })
  enteredBy!: string | null;

  /** A result is never verified by whoever entered it (Phase 11.5). */
  @Column({ name: "verified_by", type: "uuid", nullable: true })
  verifiedBy!: string | null;

  /**
   * When it was verified — the closing end of the turnaround time
   * (docs/PHASES.md Phase 11.5).
   *
   * `updated_at` cannot stand in for this: it moves whenever anything
   * touches the row. Cleared with `verified_by` whenever the result stops
   * being verified, and a CHECK constraint refuses a row where only one of
   * the two is set.
   */
  @Column({ name: "verified_at", type: "timestamptz", nullable: true })
  verifiedAt!: Date | null;

  @Column(VERSION_COLUMN)
  version!: number;
}
