import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { TenantStatus } from "../../database/entities/status.js";

/**
 * A laboratory organisation — the isolation boundary for everything else
 * (docs/MULTI_TENANCY.md §2).
 *
 * The only table that is not itself tenant-scoped (docs/DATABASE.md §39).
 */
@Entity("tenants")
@Index("uq_tenants_code", ["code"], { unique: true })
export class Tenant extends BaseEntity {
  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  /** Short human-readable identifier. Globally unique — tenants are the root. */
  @Column({ name: "code", type: "varchar", length: 50 })
  code!: string;

  /**
   * A suspended tenant keeps its data but loses access
   * (docs/MULTI_TENANCY.md §28).
   */
  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: TenantStatus;

  /**
   * Whether its plan includes reports. Off never means the server cannot make
   * them: `FEATURE_REPORTS` answers that, and both have to be on.
   */
  @Column({ name: "reports_included", type: "boolean", default: true })
  reportsIncluded!: boolean;

  /** Read by `laboratory_billing`, and enforced only once billing starts (docs/SAAS_PLAN.md §5). */
  @Column({ name: "trial_ends_at", type: "timestamptz", nullable: true })
  trialEndsAt!: Date | null;
}
