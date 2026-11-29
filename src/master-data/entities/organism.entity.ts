import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { GramStain, RecordStatus } from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * An organism a culture can grow (docs/PHASES.md Phase 11.1).
 *
 * Tenant-owned rather than a shared reference list, like every other
 * catalogue here. A laboratory reports the organisms it is equipped to
 * identify, spelled the way its own reports spell them, and a global list
 * would make one tenant's curation everyone's (docs/DATABASE.md §7).
 *
 * Retired, never deleted: Phase 11.3 isolates name the organism they grew,
 * and a report reprinted years later must still resolve it
 * (docs/DATABASE.md §43).
 */
@Entity("organisms")
@Index("uq_organisms_tenant_code", ["tenantId", "code"], { unique: true })
@Index("ix_organisms_tenant", ["tenantId"])
export class Organism extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  @Column({ name: "code", type: "varchar", length: 50 })
  code!: string;

  /**
   * The Gram reaction, which is how a microbiologist groups a susceptibility
   * report. `NOT_APPLICABLE` covers yeasts, moulds and parasites — they
   * belong in this master and have no Gram reaction, which is a different
   * statement from "not recorded".
   */
  @Column({ name: "gram_stain", type: "varchar", length: 20, default: "NOT_APPLICABLE" })
  gramStain!: GramStain;

  @Column({ name: "description", type: "text", nullable: true })
  description!: string | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;
}
