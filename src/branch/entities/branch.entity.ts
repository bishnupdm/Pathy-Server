import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { RecordStatus } from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * A physical laboratory location within a tenant.
 *
 * Branch is a second authorisation axis, not a finer tenant: a user may belong
 * to a tenant yet reach only some of its branches
 * (docs/MULTI_TENANCY.md §11).
 */
@Entity("branches")
@Index("uq_branches_tenant_code", ["tenantId", "code"], { unique: true })
@Index("ix_branches_tenant", ["tenantId"])
export class Branch extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  /** Unique within the tenant, not globally (docs/MULTI_TENANCY.md §10). */
  @Column({ name: "code", type: "varchar", length: 50 })
  code!: string;

  @Column({ name: "address", type: "text", nullable: true })
  address!: string | null;

  @Column({ name: "phone", type: "varchar", length: 30, nullable: true })
  phone!: string | null;

  @Column({ name: "email", type: "varchar", length: 255, nullable: true })
  email!: string | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;

  // --- Report identity (docs/PHASES.md Phase 12.1) -------------------------
  //
  // Deferred out of Phase 10 precisely because the letterhead needs `files`
  // to exist. `address`, `phone` and `email` above are the address block a
  // report prints; these four are what a document needs beyond them.

  /**
   * The entity accountable for the report — "Sunrise Diagnostics Private
   * Limited" — where `name` is what staff call the place. A report carries
   * the first, and printing the second in its place is a compliance problem
   * rather than a cosmetic one. Falls back to `name` when unset.
   */
  @Column({ name: "legal_name", type: "varchar", length: 200, nullable: true })
  legalName!: string | null;

  @Column({ name: "accreditation_number", type: "varchar", length: 100, nullable: true })
  accreditationNumber!: string | null;

  /**
   * The letterhead image, embedded into a rendered report as a data URI.
   *
   * A composite foreign key onto `files (id, tenant_id)` — the direction
   * integrity runs, since `files.entity_id` is polymorphic and can carry
   * none (docs/DATABASE.md §29).
   */
  @Column({ name: "letterhead_file_id", type: "uuid", nullable: true })
  letterheadFileId!: string | null;

  /** The standing note along the foot of every report this branch issues. */
  @Column({ name: "report_footer", type: "text", nullable: true })
  reportFooter!: string | null;
}
