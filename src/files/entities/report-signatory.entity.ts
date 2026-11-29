import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { RecordStatus } from "../../database/entities/status.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { User } from "../../users/entities/user.entity.js";
import { StoredFile } from "./file.entity.js";

/**
 * Somebody authorised to sign this branch's reports
 * (docs/PHASES.md Phase 12.1, docs/DATABASE.md §5.1).
 *
 * ## Why `user_id` is optional
 *
 * A consultant pathologist who signs a histopathology report and never logs
 * into this system is ordinary. So the row stands on its own, and the link
 * to a user is what lets Phase 12.2 answer "who verified this, and what do
 * we print under their name" — resolved through a partial unique index, so
 * that question has exactly one answer per branch.
 *
 * ## Retired, never deleted
 *
 * A released report names the person who signed it. A row that vanished
 * would leave a released document unable to say who stood behind it, so
 * `status` is how a signatory leaves and every key onto this table is
 * `ON DELETE RESTRICT`.
 */
@Entity("report_signatories")
@Index("ix_report_signatories_branch", ["tenantId", "branchId", "displayOrder"])
export class ReportSignatory extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "branch_id", type: "uuid" })
  branchId!: string;

  @ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "branch_id" })
  branch!: Branch;

  /** Null for a signatory who is not a user of this system. */
  @Column({ name: "user_id", type: "uuid", nullable: true })
  userId!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "user_id" })
  user!: User | null;

  /** As it prints. Not derived from the user's account name, which changes. */
  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  /** "Consultant Pathologist", "Chief Technologist". */
  @Column({ name: "designation", type: "varchar", length: 200, nullable: true })
  designation!: string | null;

  /** The council registration a signed report is expected to carry. */
  @Column({ name: "registration_number", type: "varchar", length: 100, nullable: true })
  registrationNumber!: string | null;

  @Column({ name: "signature_file_id", type: "uuid", nullable: true })
  signatureFileId!: string | null;

  @ManyToOne(() => StoredFile, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "signature_file_id" })
  signatureFile!: StoredFile | null;

  /** The order signatures print in along the foot of a report. */
  @Column({ name: "display_order", type: "integer", default: 0 })
  displayOrder!: number;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;
}
