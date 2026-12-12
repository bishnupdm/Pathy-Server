import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { ExternalReportMethod, RecordStatus } from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * A reference laboratory this one sends work to (docs/PHASES.md Phase 19).
 *
 * Tenant-owned configuration, like `tests` and `doctors` — one laboratory's
 * commercial arrangements are not another's, and `docs/MULTI_TENANCY.md` §12
 * puts configuration at tenant level with optional branch associations.
 *
 * ## Retired, never deleted
 *
 * `status` is `RECORD_STATUSES` and every referral references this row with
 * `ON DELETE RESTRICT`, so a laboratory that has ever been used cannot be
 * removed — the attempt raises SQLSTATE **23001** and the service turns it
 * into a refusal naming retirement as the alternative. That is the rule
 * every master in this system follows (`docs/DATABASE.md` §43): a referral
 * raised three years ago has to keep resolving the laboratory that ran it.
 *
 * ## Branch availability is a boolean plus rows, not an absence
 *
 * `all_branches` defaults to true, and `external_laboratory_branches`
 * carries the exceptions. The alternative — "no rows means every branch" —
 * was rejected for the reason `branches.status` turned out to be
 * load-bearing: an absence that means "everywhere" is indistinguishable
 * from an absence that means "nowhere yet", and the permissive reading is
 * how a withdrawn arrangement quietly stays available.
 *
 * ## Turnaround is minutes
 *
 * `default_turnaround_minutes`, matching `tests.turnaround_time` exactly, so
 * the overdue predicate and the worklist's breach predicate speak one unit.
 * Null where the laboratory has not committed to one — a referral to such a
 * laboratory simply has no expected date, which is honest, rather than a
 * date computed from a number nobody agreed.
 */
@Entity("external_laboratories")
@Index("uq_external_laboratories_tenant_code", ["tenantId", "code"], { unique: true })
@Index("ix_external_laboratories_tenant", ["tenantId"])
export class ExternalLaboratory extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  /** This laboratory's own code for them. Unique within the tenant. */
  @Column({ name: "code", type: "varchar", length: 50 })
  code!: string;

  @Column({ name: "contact_person", type: "varchar", length: 160, nullable: true })
  contactPerson!: string | null;

  @Column({ name: "phone", type: "varchar", length: 30, nullable: true })
  phone!: string | null;

  @Column({ name: "email", type: "varchar", length: 255, nullable: true })
  email!: string | null;

  @Column({ name: "address", type: "text", nullable: true })
  address!: string | null;

  @Column({ name: "city", type: "varchar", length: 120, nullable: true })
  city!: string | null;

  @Column({ name: "state", type: "varchar", length: 120, nullable: true })
  state!: string | null;

  @Column({ name: "postal_code", type: "varchar", length: 20, nullable: true })
  postalCode!: string | null;

  @Column({ name: "registration_number", type: "varchar", length: 100, nullable: true })
  registrationNumber!: string | null;

  /**
   * Accreditation as it is to be printed — "NABL M-1234", "CAP 7654321".
   *
   * Free text for the reason `tests.method` is: it is a line on a report
   * written exactly as the accrediting body states it, not something
   * anything joins to. It reaches a released document through
   * `ReportSection.performedBy`, so it is escaped like every other
   * interpolation (`ReportHtmlService`).
   */
  @Column({ name: "accreditation", type: "varchar", length: 200, nullable: true })
  accreditation!: string | null;

  /**
   * When the accreditation lapses, where it is known.
   *
   * A `date` and not a `timestamptz`: an accreditation expires on a calendar
   * day in the issuing body's own reckoning, and attaching an instant to it
   * would make the same certificate expire on different days in two
   * branches. The one deliberate exception to §2's timestamp rule in this
   * module, for the same reason `patients.date_of_birth` is a date.
   */
  @Column({ name: "accreditation_valid_until", type: "date", nullable: true })
  accreditationValidUntil!: string | null;

  /** Who to ring when a referral is late and the usual contact has not answered. */
  @Column({ name: "escalation_contact", type: "varchar", length: 160, nullable: true })
  escalationContact!: string | null;

  @Column({ name: "escalation_phone", type: "varchar", length: 30, nullable: true })
  escalationPhone!: string | null;

  @Column({ name: "escalation_email", type: "varchar", length: 255, nullable: true })
  escalationEmail!: string | null;

  /** Minutes, like `tests.turnaround_time`. A mapping may override it. */
  @Column({ name: "default_turnaround_minutes", type: "integer", nullable: true })
  defaultTurnaroundMinutes!: number | null;

  /** How they return a report to us — never how we deliver to a patient. */
  @Column({ name: "report_method", type: "varchar", length: 20, nullable: true })
  reportMethod!: ExternalReportMethod | null;

  /** True unless `external_laboratory_branches` lists the branches. */
  @Column({ name: "all_branches", type: "boolean", default: true })
  allBranches!: boolean;

  @Column({ name: "notes", type: "text", nullable: true })
  notes!: string | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;

  @Column(VERSION_COLUMN)
  version!: number;
}
