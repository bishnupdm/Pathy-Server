import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import type { Relation } from "typeorm";

import { User } from "../../users/entities/user.entity.js";
import { Result } from "./result.entity.js";

/**
 * The record of a critical value having been telephoned through
 * (docs/DATABASE.md §26.1, docs/PHASES.md Phase 11.2).
 *
 * A value outside `reference_ranges.critical_low` / `critical_high` is not
 * merely flagged. Somebody has to tell a clinician, and the laboratory has
 * to be able to show afterwards that they did: **who was informed, when, by
 * whom, and the read-back** — the caller repeating the value back, which is
 * what catches a number misheard over a bad line.
 *
 * Append-only, like `result_versions` and `sample_events`. A correction is
 * a further acknowledgement, never an edit to this one.
 *
 * ## Why it is pinned to a version
 *
 * `resultVersion` is the result's `version` at the moment of the call. A
 * report carrying an unacknowledged critical value cannot be released
 * (Phase 12.2), and "acknowledged" has to mean *this* value: an amendment
 * that changes a critical result must ask for the call to be made again
 * rather than inheriting an answer given about a different number.
 */
@Entity("critical_value_acknowledgements")
@Index("ix_critical_acks_result", ["resultId", "resultVersion"])
@Index("ix_critical_acks_tenant", ["tenantId"])
export class CriticalValueAcknowledgement {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "result_id", type: "uuid" })
  resultId!: string;

  @ManyToOne(() => Result, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "result_id" })
  result!: Relation<Result>;

  /** The result's `version` when the call was made. */
  @Column({ name: "result_version", type: "integer" })
  resultVersion!: number;

  /** The clinician who was told. Free text: often not a system user. */
  @Column({ name: "notified_person", type: "varchar", length: 200 })
  notifiedPerson!: string;

  /** When the call happened, which is not when the server heard about it. */
  @Column({ name: "notified_at", type: "timestamptz" })
  notifiedAt!: Date;

  /** What they repeated back. A CHECK constraint refuses a blank one. */
  @Column({ name: "read_back", type: "text" })
  readBack!: string;

  @Column({ name: "notified_by", type: "uuid", nullable: true })
  notifiedBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "notified_by" })
  caller!: User | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;
}
