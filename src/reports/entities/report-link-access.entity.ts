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

import type { LinkAccessOutcome } from "../../database/entities/status.js";
import { ReportDelivery } from "./report-delivery.entity.js";

/**
 * Somebody opening a tokenised report link (docs/DATABASE.md §28.2,
 * docs/PHASES.md Phase 12.3 — "every access is logged").
 *
 * ## Refused accesses are logged too
 *
 * They are the ones worth logging most: a run of `RATE_LIMITED` or
 * `EXPIRED` against one token is what a leaked link looks like, and a log
 * that recorded only successes would show nothing at all.
 *
 * ## The log is what the rate limit counts
 *
 * Rather than a counter column beside it. One record of what happened
 * cannot disagree with itself, where a counter and a log can.
 *
 * Append-only, so there is no `updated_at` — the same statement
 * `sample_events` makes by omitting one.
 */
@Entity("report_link_accesses")
@Index("ix_report_link_accesses_delivery", ["reportDeliveryId", "accessedAt"])
@Index("ix_report_link_accesses_tenant", ["tenantId"])
export class ReportLinkAccess {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "report_delivery_id", type: "uuid" })
  reportDeliveryId!: string;

  @ManyToOne(() => ReportDelivery, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "report_delivery_id" })
  delivery!: Relation<ReportDelivery>;

  @Column({ name: "outcome", type: "varchar", length: 20 })
  outcome!: LinkAccessOutcome;

  /**
   * Who asked, as far as the transport knows.
   *
   * Both nullable and both unverified — behind a proxy an address is
   * whatever the proxy says. They are here for a human reading an access
   * trail, never for a decision.
   */
  @Column({ name: "ip_address", type: "varchar", length: 64, nullable: true })
  ipAddress!: string | null;

  @Column({ name: "user_agent", type: "varchar", length: 400, nullable: true })
  userAgent!: string | null;

  @CreateDateColumn({ name: "accessed_at", type: "timestamptz" })
  accessedAt!: Date;
}
