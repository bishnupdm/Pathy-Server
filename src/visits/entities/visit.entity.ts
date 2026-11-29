import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { VisitStatus } from "../../database/entities/status.js";
import { Doctor } from "../../doctors/entities/doctor.entity.js";
import { Patient } from "../../patients/entities/patient.entity.js";
import { Branch } from "../../branch/entities/branch.entity.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * One attendance of a patient at a branch (docs/DATABASE.md §18).
 *
 * Branch-owned as well as tenant-owned (docs/MULTI_TENANCY.md §12), and that
 * is the whole reason the entity exists: the patient is a tenant-wide record,
 * while the work done for them happens at a place, on a day, under a
 * referring doctor. Orders hang off the visit in Phase 8.
 *
 * Every parent here is tenant-owned, so every foreign key is composite —
 * `(parent_id, tenant_id)` — and PostgreSQL itself refuses a visit that
 * points at another laboratory's patient, branch or doctor
 * (docs/DATABASE.md §40). The application checks ownership first anyway, so
 * the normal failure is a clean 404 rather than a constraint error.
 *
 * `visit_number` is unique per `(tenant, branch)`, not per tenant: two
 * branches number their own visits and neither needs to know about the
 * other's counter.
 */
@Entity("visits")
@Index("uq_visits_tenant_branch_number", ["tenantId", "branchId", "visitNumber"], { unique: true })
@Index("ix_visits_tenant", ["tenantId"])
@Index("ix_visits_patient", ["tenantId", "patientId"])
@Index("ix_visits_branch_date", ["tenantId", "branchId", "visitDate"])
export class Visit extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "branch_id", type: "uuid" })
  branchId!: string;

  @ManyToOne(() => Branch, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "branch_id" })
  branch!: Branch;

  @Column({ name: "patient_id", type: "uuid" })
  patientId!: string;

  @ManyToOne(() => Patient, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "patient_id" })
  patient!: Patient;

  /** Optional: a walk-in has no referrer. */
  @Column({ name: "doctor_id", type: "uuid", nullable: true })
  doctorId!: string | null;

  @ManyToOne(() => Doctor, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "doctor_id" })
  doctor!: Doctor | null;

  /** Server-assigned business identifier, unique within the branch. */
  @Column({ name: "visit_number", type: "varchar", length: 50 })
  visitNumber!: string;

  @Column({ name: "visit_date", type: "timestamptz" })
  visitDate!: Date;

  /** Business status only — never synchronisation status (docs/PRD.md §16). */
  @Column({ name: "status", type: "varchar", length: 20, default: "OPEN" })
  status!: VisitStatus;

  @Column({ name: "notes", type: "text", nullable: true })
  notes!: string | null;

  /**
   * The user who created the visit, for the traceability docs/DESIGN.md §66
   * asks of operational records. A global user id, not a membership: the
   * person is the same person across laboratories.
   */
  @Column({ name: "created_by", type: "uuid", nullable: true })
  createdBy!: string | null;

  @Column(VERSION_COLUMN)
  version!: number;
}
