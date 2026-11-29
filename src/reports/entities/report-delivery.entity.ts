import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { DeliveryChannel, DeliveryStatus } from "../../database/entities/status.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { User } from "../../users/entities/user.entity.js";
import { ReportVersion } from "./report-version.entity.js";
import { Report } from "./report.entity.js";

/**
 * One attempt to get a released report to the patient
 * (docs/DATABASE.md §28.1, docs/PHASES.md Phase 12.3).
 *
 * ## This table is also the queue
 *
 * Delivery is the first work in this system that is not request-scoped, and
 * the phase says it needs a queue. This is it: a worker claims rows with
 * `FOR UPDATE SKIP LOCKED` and `nextAttemptAt` is the backoff. No Redis and
 * no second datastore — and a job table that is already the record of what
 * was sent cannot drift from that record.
 *
 * "A failed send must be visible and retryable rather than silently lost"
 * then costs nothing: the row is the visibility, and a retry is a status
 * and a timestamp.
 *
 * ## Keyed on the version, not the report
 *
 * "Amending a report must not count as delivered because the original was."
 * A foreign key onto `report_versions` is what makes that structurally true
 * rather than a rule a service remembers.
 */
@Entity("report_deliveries")
@Index("ix_report_deliveries_tenant", ["tenantId"])
@Index("ix_report_deliveries_report", ["tenantId", "reportId"])
export class ReportDelivery extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  /** Inherited from the report. Never accepted from a client. */
  @Column({ name: "branch_id", type: "uuid" })
  branchId!: string;

  @ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "branch_id" })
  branch!: Branch;

  @Column({ name: "report_id", type: "uuid" })
  reportId!: string;

  @ManyToOne(() => Report, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "report_id" })
  report!: Relation<Report>;

  @Column({ name: "report_version_id", type: "uuid" })
  reportVersionId!: string;

  @ManyToOne(() => ReportVersion, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "report_version_id" })
  reportVersion!: Relation<ReportVersion>;

  @Column({ name: "channel", type: "varchar", length: 20 })
  channel!: DeliveryChannel;

  /**
   * Where it was sent, snapshotted.
   *
   * Taken from the patient when the delivery is created and then stored,
   * because "which address did we actually use" has to stay answerable after
   * somebody corrects the patient's record. Null for `COUNTER`, which
   * reaches nobody: the patient is standing there.
   */
  @Column({ name: "destination", type: "varchar", length: 255, nullable: true })
  destination!: string | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "PENDING" })
  status!: DeliveryStatus;

  @Column({ name: "attempts", type: "integer", default: 0 })
  attempts!: number;

  /** When the worker may next pick this up. The backoff, in one column. */
  @Column({ name: "next_attempt_at", type: "timestamptz" })
  nextAttemptAt!: Date;

  @Column({ name: "sent_at", type: "timestamptz", nullable: true })
  sentAt!: Date | null;

  /**
   * Why the last attempt failed, in words.
   *
   * Kept even after a successful retry: the history of a delivery that took
   * three goes is more useful than a row that pretends it took one.
   */
  @Column({ name: "failure_reason", type: "text", nullable: true })
  failureReason!: string | null;

  /**
   * SHA-256 of the link token, hex encoded — never the token itself.
   *
   * The same treatment `sessions.token_hash` gets, for the same reason: the
   * token goes to the patient once in a message, and a database backup
   * should yield nothing that opens a medical record.
   */
  @Column({ name: "token_hash", type: "varchar", length: 64, nullable: true })
  tokenHash!: string | null;

  /** Always set wherever a token is. A CHECK constraint pairs the two. */
  @Column({ name: "token_expires_at", type: "timestamptz", nullable: true })
  tokenExpiresAt!: Date | null;

  @Column({ name: "requested_by", type: "uuid", nullable: true })
  requestedBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "requested_by" })
  requester!: User | null;
}
