import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity, MONEY_COLUMN, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { RecordStatus, ResultType } from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * A diagnostic test a laboratory offers (docs/DATABASE.md §11).
 *
 * `price` here is the *current* catalogue price and is not what an order is
 * billed at. Order items snapshot the price they were created with, so
 * repricing the catalogue never rewrites an existing invoice
 * (docs/DATABASE.md §20, §43).
 *
 * `department_id`, `sample_type_id` and `container_id` are all tenant-owned.
 * Their foreign keys are composite — `(…_id, tenant_id)` — so a test can
 * never reference another tenant's configuration (docs/DATABASE.md §40).
 */
@Entity("tests")
@Index("uq_tests_tenant_code", ["tenantId", "code"], { unique: true })
@Index("ix_tests_tenant", ["tenantId"])
@Index("ix_tests_department", ["departmentId"])
@Index("ix_tests_sample_type", ["sampleTypeId"])
@Index("ix_tests_container", ["containerId"])
export class Test extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "department_id", type: "uuid", nullable: true })
  departmentId!: string | null;

  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  @Column({ name: "code", type: "varchar", length: 50 })
  code!: string;

  @Column({ name: "description", type: "text", nullable: true })
  description!: string | null;

  /**
   * Which of the three result shapes this test produces
   * (docs/PHASES.md Phase 11.1).
   *
   * Set once, when the test is configured, and effectively frozen after the
   * first result exists: changing it would leave results in a table the
   * test no longer claims to use. Phase 11.5's amendment rules do not cover
   * that, and they should not have to.
   */
  @Column({ name: "result_type", type: "varchar", length: 20, default: "QUANTITATIVE" })
  resultType!: ResultType;

  /**
   * The analytical method, as a report is expected to print it — "CLIA",
   * "Enzymatic, Trinder".
   *
   * Free text rather than a master-data reference: a method is a line on a
   * report, not something anything queries or joins to, and an accredited
   * laboratory writes it exactly as its accreditation states.
   */
  @Column({ name: "method", type: "varchar", length: 200, nullable: true })
  method!: string | null;

  /**
   * Whether reporting this test needs a specimen from the patient.
   *
   * ## Why this is a column and not `sample_type_id IS NULL`
   *
   * It used to be. `SamplesService.planForOrder` skipped any test whose
   * sample type was unset, so one null carried two unrelated meanings — "no
   * tube is needed for this" and "nobody has configured this yet" — and the
   * second is indistinguishable from the first at every point downstream.
   * The consequence was not cosmetic: an unconfigured test planned no
   * specimen, so nothing was drawn, nothing was received, and
   * `ResultLifecycleService.blockedReason` returned null because there were
   * no linked samples to be waiting on. A result could be entered against a
   * patient from whom nothing was ever taken.
   *
   * So the laboratory says which it means. `true` with no `sample_type_id`
   * is a **misconfiguration**, refused when the order is placed and named in
   * the refusal; `false` is a deliberate statement that this test needs no
   * tube.
   *
   * It defaults to `true` because that is what a diagnostic test is. A
   * migration cannot know which of an existing catalogue's tests genuinely
   * need no specimen, and guessing `false` would assert the one thing
   * nobody has established — see the migration's own note.
   */
  @Column({ name: "requires_specimen", type: "boolean", default: true })
  requiresSpecimen!: boolean;

  @Column({ name: "sample_type_id", type: "uuid", nullable: true })
  sampleTypeId!: string | null;

  @Column({ name: "container_id", type: "uuid", nullable: true })
  containerId!: string | null;

  /** NUMERIC, returned as a string — never float (docs/DATABASE.md §2). */
  @Column({ name: "price", ...MONEY_COLUMN, default: 0 })
  price!: string;

  /** Expected turnaround in minutes. Null when the laboratory has not set one. */
  @Column({ name: "turnaround_time", type: "integer", nullable: true })
  turnaroundTime!: number | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;

  @Column(VERSION_COLUMN)
  version!: number;
}
