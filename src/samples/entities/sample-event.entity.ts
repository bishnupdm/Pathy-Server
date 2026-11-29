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

import type { SampleEventType } from "../../database/entities/status.js";
import { User } from "../../users/entities/user.entity.js";
import { Sample } from "./sample.entity.js";

/**
 * One thing that happened to a sample (docs/DATABASE.md §24).
 *
 * §24 says these are "append-only wherever practical", and the shape says so
 * too: there is no `updated_at` for an edit to be recorded in, and no
 * endpoint updates or deletes one. A mistaken entry is corrected by the next
 * event, not by rewriting the last.
 *
 * This is the sample's history, not the system's audit trail — that is
 * Phase 16, with its own table, its own authorisation and its own retention
 * rules (docs/DATABASE.md §30). The two are not substitutes: this one is
 * business history a technician reads on screen.
 *
 * `id` may be minted by the client. An offline device that records a
 * collection needs the event to have an identity from the moment it happens,
 * so replaying it after reconnection cannot append it twice
 * (docs/PHASES.md §16, docs/DATABASE.md §3).
 *
 * `event_time` is when the thing happened; `created_at` is when the server
 * heard about it. They are the same for an online request and deliberately
 * different for a synchronised one.
 */
@Entity("sample_events")
@Index("ix_sample_events_sample", ["sampleId", "eventTime"])
@Index("ix_sample_events_tenant", ["tenantId"])
export class SampleEvent {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "sample_id", type: "uuid" })
  sampleId!: string;

  @ManyToOne(() => Sample, { onDelete: "CASCADE", nullable: false })
  @JoinColumn({ name: "sample_id" })
  sample!: Relation<Sample>;

  @Column({ name: "event_type", type: "varchar", length: 30 })
  eventType!: SampleEventType;

  @Column({ name: "event_time", type: "timestamptz" })
  eventTime!: Date;

  /** Who did it. Null only for events a future job records on nobody's behalf. */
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
