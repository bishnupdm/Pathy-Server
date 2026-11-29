import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { DeliveryChannel } from "../../database/entities/status.js";
import { User } from "../../users/entities/user.entity.js";
import { Patient } from "./patient.entity.js";

/**
 * Whether this patient has agreed to be sent their report this way
 * (docs/DATABASE.md §17.1, docs/PHASES.md Phase 12.3 — "consent to a
 * channel is recorded against the patient").
 *
 * ## One row per patient per channel
 *
 * Consent is a **state**, not a log: the useful question is "may we email
 * this person", and one row answers it. Who changed it and when is the audit
 * trail's question (§30), which is why there is no history table here.
 *
 * ## Absent means no
 *
 * A patient with no row for a channel has not consented to it. Consent is
 * not something to default to yes for, and an absent record is not the same
 * as a granted one.
 *
 * `COUNTER` needs none and is never asked for: handing somebody their own
 * report while they stand at the desk is not a disclosure they have to
 * authorise in advance. The channel is in the value set so a laboratory that
 * wants the record can keep one.
 */
@Entity("patient_delivery_consents")
@Index("uq_patient_delivery_consents_patient_channel", ["patientId", "channel"], { unique: true })
@Index("ix_patient_delivery_consents_tenant", ["tenantId"])
export class PatientDeliveryConsent extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "patient_id", type: "uuid" })
  patientId!: string;

  @ManyToOne(() => Patient, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "patient_id" })
  patient!: Patient;

  @Column({ name: "channel", type: "varchar", length: 20 })
  channel!: DeliveryChannel;

  @Column({ name: "granted", type: "boolean" })
  granted!: boolean;

  /** Who recorded the answer. Never the patient — they are not a user here. */
  @Column({ name: "recorded_by", type: "uuid", nullable: true })
  recordedBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "recorded_by" })
  recorder!: User | null;
}
