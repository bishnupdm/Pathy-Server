import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";

/**
 * An allowed value for an `OPTION` test parameter.
 *
 * NOTE: `docs/DATABASE.md` lists `test_parameter_options` among the
 * tenant-owned master-data tables (§7) and `docs/PHASES.md` §8 requires it,
 * but neither document defines its columns. The shape below is inferred from
 * its only stated purpose — constraining a parameter whose `data_type` is
 * `OPTION` to a fixed set of values, such as Positive / Negative / Indeterminate.
 * It should be confirmed before Phase 6 builds master-data CRUD on top of it.
 */
@Entity("test_parameter_options")
@Index("uq_test_parameter_options_parameter_value", ["testParameterId", "value"], { unique: true })
@Index("ix_test_parameter_options_parameter", ["testParameterId"])
@Index("ix_test_parameter_options_tenant", ["tenantId"])
export class TestParameterOption extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "test_parameter_id", type: "uuid" })
  testParameterId!: string;

  /** Stored on the result. Stable — editing it rewrites historical meaning. */
  @Column({ name: "value", type: "varchar", length: 100 })
  value!: string;

  /** What the user sees. Safe to edit; falls back to `value` when absent. */
  @Column({ name: "label", type: "varchar", length: 200, nullable: true })
  label!: string | null;

  @Column({ name: "display_order", type: "integer", default: 0 })
  displayOrder!: number;
}
