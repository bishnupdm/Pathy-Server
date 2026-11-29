import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { ParameterDataType } from "../../database/entities/status.js";

/**
 * One measured value within a test (docs/DATABASE.md §12).
 *
 * A "Lipid Profile" test carries several parameters; each is what a
 * technician actually enters a result against in Phase 11.
 *
 * `data_type` decides how a result is captured and validated. `OPTION`
 * parameters draw their allowed values from `test_parameter_options`.
 */
@Entity("test_parameters")
@Index("uq_test_parameters_test_code", ["testId", "code"], { unique: true })
@Index("ix_test_parameters_test", ["testId"])
@Index("ix_test_parameters_tenant", ["tenantId"])
export class TestParameter extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "test_id", type: "uuid" })
  testId!: string;

  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  @Column({ name: "code", type: "varchar", length: 50 })
  code!: string;

  @Column({ name: "data_type", type: "varchar", length: 20, default: "NUMERIC" })
  dataType!: ParameterDataType;

  /** Unit of measure, e.g. "mg/dL". Absent for text and boolean parameters. */
  @Column({ name: "unit", type: "varchar", length: 50, nullable: true })
  unit!: string | null;

  /**
   * True when the value is derived rather than measured — the A:G ratio,
   * LDL by Friedewald, eGFR (docs/PHASES.md Phase 11.1).
   *
   * A calculated parameter is never keyed in. It is a separate flag from
   * `formula` being present so that the database can require the two to
   * agree; two fields that can contradict each other are how a parameter
   * ends up both calculated and uncomputable.
   */
  @Column({ name: "is_calculated", type: "boolean", default: false })
  isCalculated!: boolean;

  /**
   * The expression, over the **codes** of other parameters on the same test
   * — `(ALB / (TP - ALB))`.
   *
   * Codes rather than ids because this is configuration a laboratory reads
   * and edits, and a UUID in an expression is unreadable. `FormulaService`
   * resolves the codes and is the only thing that evaluates this, in SQL
   * over NUMERIC — never in JavaScript, whose only numeric type is a double
   * (docs/DATABASE.md §2, docs/PHASES.md Phase 11.1).
   */
  @Column({ name: "formula", type: "text", nullable: true })
  formula!: string | null;

  /** Ordering on result-entry screens and printed reports. */
  @Column({ name: "display_order", type: "integer", default: 0 })
  displayOrder!: number;
}
