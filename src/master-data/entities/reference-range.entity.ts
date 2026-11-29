import { Column, Entity, Index } from "typeorm";

import { BaseEntity, MEASUREMENT_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { AgeUnit, ReferenceGender } from "../../database/entities/status.js";

/**
 * The normal and critical bounds for a test parameter (docs/DATABASE.md §13).
 *
 * Ranges are **versioned and time-bounded**, not edited in place. A result
 * reported in 2024 was interpreted against the range in force in 2024, and
 * reprinting that report later must still show that interpretation — so a
 * revised range is a new row with a new `effective_from`, and the superseded
 * row keeps its `effective_to` (docs/DATABASE.md §43, docs/PRD.md §18).
 *
 * `effective_to` NULL means "still in force".
 *
 * Bounds are nullable because real ranges are often one-sided — a parameter
 * may have an upper limit and no meaningful lower one. `critical_low` and
 * `critical_high` mark values needing urgent clinical attention, which is a
 * different question from being outside the normal range.
 */
@Entity("reference_ranges")
@Index("ix_reference_ranges_parameter", ["testParameterId"])
@Index("ix_reference_ranges_tenant", ["tenantId"])
@Index("ix_reference_ranges_effective", ["testParameterId", "effectiveFrom", "effectiveTo"])
export class ReferenceRange extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "test_parameter_id", type: "uuid" })
  testParameterId!: string;

  /** `ANY` when the range does not vary by sex. */
  @Column({ name: "gender", type: "varchar", length: 10, default: "ANY" })
  gender!: ReferenceGender;

  @Column({ name: "age_min", type: "integer", nullable: true })
  ageMin!: number | null;

  @Column({ name: "age_max", type: "integer", nullable: true })
  ageMax!: number | null;

  /** Unit for the age bounds — neonatal ranges are expressed in days. */
  @Column({ name: "age_unit", type: "varchar", length: 10, default: "YEAR" })
  ageUnit!: AgeUnit;

  @Column({ name: "low_value", ...MEASUREMENT_COLUMN, nullable: true })
  lowValue!: string | null;

  @Column({ name: "high_value", ...MEASUREMENT_COLUMN, nullable: true })
  highValue!: string | null;

  @Column({ name: "critical_low", ...MEASUREMENT_COLUMN, nullable: true })
  criticalLow!: string | null;

  @Column({ name: "critical_high", ...MEASUREMENT_COLUMN, nullable: true })
  criticalHigh!: string | null;

  @Column({ name: "effective_from", type: "timestamptz" })
  effectiveFrom!: Date;

  /** NULL while this range is the one currently in force. */
  @Column({ name: "effective_to", type: "timestamptz", nullable: true })
  effectiveTo!: Date | null;

  @Column(VERSION_COLUMN)
  version!: number;
}
