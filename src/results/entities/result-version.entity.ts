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

import { MEASUREMENT_COLUMN } from "../../database/entities/columns.js";
import type { ResultFlag, ResultStatus } from "../../database/entities/status.js";
import { User } from "../../users/entities/user.entity.js";
import { Result } from "./result.entity.js";

/**
 * What a result said, each time it was stated (docs/DATABASE.md §26).
 *
 * A version row is written every time a result is submitted, and from
 * Phase 11.5 every time one is amended. **Never overwrite a historical
 * version** (docs/PHASES.md §17): a released report has to be reproducible
 * years later, and an amended result has to be able to show what it
 * previously said and why it changed.
 *
 * Append-only, so there is no `updated_at` — the same statement
 * `sample_events` makes by omitting one. `BaseEntity` is not extended for
 * that reason; the two columns it would add are the two this table must not
 * have.
 *
 * `reason` is null for the first version: the value was entered, not
 * changed. Phase 11.5 requires one for every amendment after it.
 */
@Entity("result_versions")
@Index("uq_result_versions_result_number", ["resultId", "versionNumber"], { unique: true })
@Index("ix_result_versions_tenant", ["tenantId"])
export class ResultVersion {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "result_id", type: "uuid" })
  resultId!: string;

  @ManyToOne(() => Result, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "result_id" })
  result!: Relation<Result>;

  /** Dense from 1, matching the `version` the result held when written. */
  @Column({ name: "version_number", type: "integer" })
  versionNumber!: number;

  @Column({ name: "value_numeric", ...MEASUREMENT_COLUMN, nullable: true })
  valueNumeric!: string | null;

  @Column({ name: "value_text", type: "text", nullable: true })
  valueText!: string | null;

  @Column({ name: "unit", type: "varchar", length: 50, nullable: true })
  unit!: string | null;

  @Column({ name: "flag", type: "varchar", length: 20, nullable: true })
  flag!: ResultFlag | null;

  /**
   * The status the result reached in this version.
   *
   * Not in §26's column list. Without it the history says what the value
   * was but not what it meant — a version written at submission and one
   * written at verification are different events, and an inspection asks
   * which is which.
   */
  @Column({ name: "status", type: "varchar", length: 20 })
  status!: ResultStatus;

  /** Why the value changed. Null on the first version. */
  @Column({ name: "reason", type: "text", nullable: true })
  reason!: string | null;

  @Column({ name: "created_by", type: "uuid", nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "created_by" })
  author!: User | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;
}
