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

import { StoredFile } from "../../files/entities/file.entity.js";
import { User } from "../../users/entities/user.entity.js";
import { Report } from "./report.entity.js";

/**
 * What a report said, each time it was generated (docs/DATABASE.md §28).
 *
 * ## The PDF is the record
 *
 * `file_id` is NOT NULL and retrieval serves those stored bytes rather than
 * re-rendering. That is what makes "a released report renders identically
 * on every later retrieval" true by construction: the document does not
 * depend on the results still saying what they said, on the letterhead
 * still being the same image, or on the renderer still laying out the same
 * way in five years.
 *
 * It is also why `micro_result_versions` could keep its history as a JSON
 * snapshot (§25.1) — reproducing a released document was never that table's
 * job, because it is this one's.
 *
 * ## Append-only
 *
 * No `updated_at`, for the same reason `result_versions` has none. A
 * released version is immutable; a correction is a further version.
 * `released_at` is the one field written after insert, and only once —
 * releasing is not editing what the version says.
 */
@Entity("report_versions")
@Index("uq_report_versions_report_number", ["reportId", "versionNumber"], { unique: true })
@Index("ix_report_versions_tenant", ["tenantId"])
export class ReportVersion {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "report_id", type: "uuid" })
  reportId!: string;

  @ManyToOne(() => Report, (report) => report.versions, {
    onDelete: "RESTRICT",
    nullable: false,
  })
  @JoinColumn({ name: "report_id" })
  report!: Relation<Report>;

  /** Dense from 1. The number printed on the document. */
  @Column({ name: "version_number", type: "integer" })
  versionNumber!: number;

  @Column({ name: "file_id", type: "uuid" })
  fileId!: string;

  @ManyToOne(() => StoredFile, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "file_id" })
  file!: StoredFile;

  @Column({ name: "generated_at", type: "timestamptz" })
  generatedAt!: Date;

  /** When this version went to the patient. Null while it has not. */
  @Column({ name: "released_at", type: "timestamptz", nullable: true })
  releasedAt!: Date | null;

  @Column({ name: "created_by", type: "uuid", nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "created_by" })
  author!: User | null;

  /**
   * Why this version exists.
   *
   * Null on version 1 — the report was generated, not changed. Required on
   * every version after it, and a CHECK constraint enforces that rather
   * than a service: "an amendment creates a new version carrying a reason"
   * is the phase's critical rule, and a rule that can only be broken by
   * editing a constraint is a different class of rule.
   */
  @Column({ name: "release_reason", type: "text", nullable: true })
  releaseReason!: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;
}
