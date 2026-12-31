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
import type { ReportContent } from "../report-content.js";

/**
 * What a report said, each time it was generated (docs/DATABASE.md §28).
 *
 * ## What it says is the record, and the PDF is drawn from it
 *
 * `content` holds everything the document says, settled when the version was made.
 * The PDF is drawn from that each time it is asked for and kept nowhere, so a result
 * or a name changed since cannot reach it. What can move is the drawing: it is in the
 * branch's template as it is now, and a later change to the layout code reaches old
 * reports as well. Neither changes a word or a figure the version holds.
 *
 * A version made before `content` existed has `file_id`, its own PDF, and goes
 * on giving that. A CHECK allows one or the other.
 *
 * ## Append-only
 *
 * No `updated_at`, for the same reason `result_versions` has none. A
 * released version is immutable, which a trigger holds to; a correction is a
 * further version. Until then making the report again replaces what it says.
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

  /** Read only by `ReportPdfService`, which asks for it by name. */
  @Column({ name: "content", type: "jsonb", nullable: true, select: false })
  content!: ReportContent | null;

  /** The PDF of a version made before `content`. */
  @Column({ name: "file_id", type: "uuid", nullable: true })
  fileId!: string | null;

  @ManyToOne(() => StoredFile, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "file_id" })
  file!: StoredFile | null;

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
