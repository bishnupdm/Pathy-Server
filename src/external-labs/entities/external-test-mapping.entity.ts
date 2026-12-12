import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import type { Relation } from "typeorm";

import {
  BaseEntity,
  MEASUREMENT_COLUMN,
  MONEY_COLUMN,
  VERSION_COLUMN,
} from "../../database/entities/columns.js";
import type { RecordStatus } from "../../database/entities/status.js";
import { Container } from "../../master-data/entities/container.entity.js";
import { SampleType } from "../../master-data/entities/sample-type.entity.js";
import { Test } from "../../master-data/entities/test.entity.js";
import { ExternalLaboratory } from "./external-laboratory.entity.js";

/**
 * One internal test as one external laboratory names, prices and handles it
 * (docs/PHASES.md Phase 19).
 *
 * ## It is a mapping, not a second catalogue
 *
 * The internal `tests` row stays the single definition of what was ordered,
 * what it is called on the report and what parameters it reports. This row
 * says only how to ask somebody else for it. Nothing here is read when a
 * result is interpreted: reference ranges, parameters and the result type
 * all still come from the internal test, because a value measured elsewhere
 * is still reported against this laboratory's own configuration.
 *
 * ## One mapping per laboratory per test; many laboratories per test
 *
 * `UNIQUE (tenant_id, external_laboratory_id, test_id)`. A single internal
 * test may be supported by several laboratories, which is the point — the
 * person raising a referral chooses between them.
 *
 * ## `is_preferred` pre-selects; it never routes
 *
 * A partial unique index allows at most one preferred **active** mapping per
 * internal test, and the referral drawer opens on it. Nothing routes a test
 * automatically: the brief is explicit that outsourcing is a decision
 * somebody takes, and a default that silently became an action would be the
 * opposite of that.
 *
 * ## Its cost is snapshotted onto the referral, not read back
 *
 * `cost` is the current agreed rate. A referral copies it, together with the
 * external name and code, at the moment it is raised — the same rule
 * `order_items` follows for a catalogue price (`docs/DATABASE.md` §43).
 * Renegotiating a rate next quarter must not rewrite what last quarter's
 * referrals were quoted.
 *
 * ## Its specimen columns describe *their* requirement
 *
 * `sample_type_id` and `container_id` here are what the external laboratory
 * asks for, and they are **not** used to plan anything. The specimen is
 * planned from the internal test by `SamplesService.planForOrder`, which is
 * the only thing that decides which tubes an order needs. These columns are
 * read by a human comparing the tube they hold against what the receiving
 * laboratory will accept, and surfaced on the dispatch screen for exactly
 * that purpose.
 */
@Entity("external_test_mappings")
@Index("uq_external_test_mappings_lab_test", ["tenantId", "externalLaboratoryId", "testId"], {
  unique: true,
})
@Index("ix_external_test_mappings_tenant", ["tenantId"])
@Index("ix_external_test_mappings_test", ["tenantId", "testId"])
@Index("ix_external_test_mappings_lab", ["tenantId", "externalLaboratoryId"])
export class ExternalTestMapping extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "external_laboratory_id", type: "uuid" })
  externalLaboratoryId!: string;

  /** `Relation<T>` for the reason given on `OrderItem.order`. */
  @ManyToOne(() => ExternalLaboratory, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "external_laboratory_id" })
  externalLaboratory!: Relation<ExternalLaboratory>;

  @Column({ name: "test_id", type: "uuid" })
  testId!: string;

  @ManyToOne(() => Test, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "test_id" })
  test!: Test;

  /** What they call it. Printed on the dispatch manifest, never on the report. */
  @Column({ name: "external_test_name", type: "varchar", length: 200 })
  externalTestName!: string;

  @Column({ name: "external_test_code", type: "varchar", length: 60, nullable: true })
  externalTestCode!: string | null;

  @Column({ name: "external_description", type: "text", nullable: true })
  externalDescription!: string | null;

  /** NUMERIC, returned as a string — never float (docs/DATABASE.md §2). */
  @Column({ name: "cost", ...MONEY_COLUMN, default: 0 })
  cost!: string;

  /** Minutes, overriding the laboratory's default where it differs. */
  @Column({ name: "turnaround_minutes", type: "integer", nullable: true })
  turnaroundMinutes!: number | null;

  /** What specimen *they* ask for. Not what the order plans — see the class note. */
  @Column({ name: "sample_type_id", type: "uuid", nullable: true })
  sampleTypeId!: string | null;

  @ManyToOne(() => SampleType, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "sample_type_id" })
  sampleType!: SampleType | null;

  @Column({ name: "container_id", type: "uuid", nullable: true })
  containerId!: string | null;

  @ManyToOne(() => Container, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "container_id" })
  container!: Container | null;

  /**
   * Minimum volume in millilitres.
   *
   * One stated unit rather than a number beside a unit column, so two
   * mappings cannot express the same requirement two ways. NUMERIC and
   * returned as a string, like every other measurement here — a volume is
   * compared against what is in a tube and has no business passing through
   * a double.
   */
  @Column({ name: "minimum_volume_ml", ...MEASUREMENT_COLUMN, nullable: true })
  minimumVolumeMl!: string | null;

  @Column({ name: "handling_instructions", type: "text", nullable: true })
  handlingInstructions!: string | null;

  /** At most one preferred active mapping per internal test. Pre-selects only. */
  @Column({ name: "is_preferred", type: "boolean", default: false })
  isPreferred!: boolean;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;

  @Column(VERSION_COLUMN)
  version!: number;
}
