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

import type { ReferralEventType } from "../../database/entities/status.js";
import { User } from "../../users/entities/user.entity.js";
import { ExternalReferral } from "./external-referral.entity.js";

/**
 * One thing that happened to a referral (docs/PHASES.md Phase 19).
 *
 * Modelled on `sample_events`, deliberately and completely: append-only,
 * with no `updated_at` for an edit to be recorded in and no endpoint that
 * updates or deletes a row. A mistaken entry is corrected by the next event,
 * not by rewriting the last.
 *
 * ## One table, four of the brief's requirements
 *
 * The brief asks separately for dispatch history, result history, follow-up
 * notes with contact history, and delayed-referral reasons. All four are the
 * same thing — a dated note about a referral, by somebody, of a known kind —
 * and four tables would be four screens that could disagree about the order
 * events happened in. `REFERRAL_EVENT_TYPES` carries `FOLLOW_UP`,
 * `DELAY_NOTED` and `COST_UPDATED` precisely so the three that change no
 * status still have somewhere to live.
 *
 * This is the referral's business history, not the system's audit trail —
 * that is Phase 16, with its own table, authorisation and retention rules
 * (`docs/DATABASE.md` §30). The two are not substitutes.
 *
 * `id` may be minted by the client, for the reason `sample_events` allows
 * it: replaying a recorded event after a reconnection must append it once
 * rather than twice. `event_time` is when the thing happened; `created_at`
 * is when the server heard about it, and for a telephone call logged an hour
 * later those are properly different.
 */
@Entity("external_referral_events")
@Index("ix_external_referral_events_referral", ["referralId", "eventTime"])
@Index("ix_external_referral_events_tenant", ["tenantId"])
export class ExternalReferralEvent {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "referral_id", type: "uuid" })
  referralId!: string;

  /** `Relation<T>` for the reason given on `OrderItem.order`. */
  @ManyToOne(() => ExternalReferral, { onDelete: "CASCADE", nullable: false })
  @JoinColumn({ name: "referral_id" })
  referral!: Relation<ExternalReferral>;

  @Column({ name: "event_type", type: "varchar", length: 30 })
  eventType!: ReferralEventType;

  @Column({ name: "event_time", type: "timestamptz" })
  eventTime!: Date;

  /** Who did it. Null only for an event a future job records on nobody's behalf. */
  @Column({ name: "performed_by", type: "uuid", nullable: true })
  performedBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "performed_by" })
  performer!: User | null;

  @Column({ name: "notes", type: "text", nullable: true })
  notes!: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;
}
