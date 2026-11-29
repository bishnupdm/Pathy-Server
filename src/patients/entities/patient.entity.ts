import { Column, DeleteDateColumn, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { BloodGroup, PatientGender } from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * A person this laboratory tests (docs/DATABASE.md §17).
 *
 * Tenant-owned and **not** branch-owned (docs/MULTI_TENANCY.md §12): a
 * patient registered at one branch must be findable at another, or the same
 * person is registered twice the moment they visit a second location. The
 * visit is what carries the branch.
 *
 * Two identities live on this row and they are not interchangeable
 * (docs/DATABASE.md §3):
 *
 * - `id` is a UUID the *client* may mint before the record ever reaches the
 *   server, which is what makes an offline-created patient identifiable from
 *   the moment it exists.
 * - `patient_code` is the business identifier staff read out and search by.
 *   It is assigned by the server and only by the server, because it comes
 *   from a per-tenant counter no offline client can hold
 *   (docs/DATABASE.md §37).
 *
 * `version` is the optimistic-concurrency field of docs/DATABASE.md §38: a
 * client submitting an update against version 4 when the server holds 5 gets
 * a conflict, never a silent overwrite.
 */
@Entity("patients")
@Index("uq_patients_tenant_code", ["tenantId", "patientCode"], { unique: true })
@Index("ix_patients_tenant", ["tenantId"])
@Index("ix_patients_phone", ["tenantId", "phone"])
export class Patient extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  /** Server-assigned, unique within the tenant. Never supplied by a client. */
  @Column({ name: "patient_code", type: "varchar", length: 50 })
  patientCode!: string;

  @Column({ name: "first_name", type: "varchar", length: 100 })
  firstName!: string;

  /**
   * Nullable: a great many people are recorded under a single name, and
   * demanding a surname would have staff type a placeholder into a field
   * that duplicate detection then compares against.
   */
  @Column({ name: "last_name", type: "varchar", length: 100, nullable: true })
  lastName!: string | null;

  /**
   * A calendar date, not a timestamp. A date of birth has no time and no
   * timezone; storing it as TIMESTAMPTZ would shift it across a midnight
   * boundary for a laboratory in another zone.
   */
  @Column({ name: "date_of_birth", type: "date", nullable: true })
  dateOfBirth!: string | null;

  /**
   * True when `date_of_birth` was derived from an age the patient stated
   * rather than read off a document.
   *
   * A great many people arrive knowing their age and not their birth date,
   * and Phase 11 needs an age to pick a reference range. Rather than carry a
   * second representation that would have to be kept in step — and that
   * would quietly go stale as the year turned — the server converts the
   * stated age to a birth date once and flags it. Everything downstream
   * still computes the age from one column; this only says how precise that
   * column is, so a screen can render "≈ 40 y" instead of a date nobody
   * asserted.
   */
  @Column({ name: "dob_is_estimated", type: "boolean", default: false })
  dobIsEstimated!: boolean;

  @Column({ name: "gender", type: "varchar", length: 10 })
  gender!: PatientGender;

  @Column({ name: "phone", type: "varchar", length: 30, nullable: true })
  phone!: string | null;

  @Column({ name: "email", type: "varchar", length: 255, nullable: true })
  email!: string | null;

  @Column({ name: "address", type: "text", nullable: true })
  address!: string | null;

  @Column({ name: "blood_group", type: "varchar", length: 5, nullable: true })
  bloodGroup!: BloodGroup | null;

  @Column(VERSION_COLUMN)
  version!: number;

  /**
   * Reserved by docs/DATABASE.md §17, and nothing sets it yet.
   *
   * Phase 7 exposes no way to remove a patient: visits reference them and a
   * laboratory's obligation to its records outlives its interest in tidying
   * them. The column exists so that when a removal path does arrive it is a
   * soft delete rather than a schema change — and declaring it as TypeORM's
   * delete-date column means every query written between now and then
   * already excludes removed rows.
   */
  @DeleteDateColumn({ name: "deleted_at", type: "timestamptz", nullable: true })
  deletedAt!: Date | null;
}
