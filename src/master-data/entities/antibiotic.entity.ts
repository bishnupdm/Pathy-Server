import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { RecordStatus } from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * An antibiotic a susceptibility panel can test against
 * (docs/PHASES.md Phase 11.1).
 *
 * One axis of the grid Phase 11.3 builds — the other is the organism
 * isolated. Tenant-owned for the same reason every catalogue here is: a
 * laboratory tests the panel it stocks.
 */
@Entity("antibiotics")
@Index("uq_antibiotics_tenant_code", ["tenantId", "code"], { unique: true })
@Index("ix_antibiotics_tenant", ["tenantId"])
export class Antibiotic extends BaseEntity {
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
   * The class — "Beta-lactam", "Aminoglycoside" — which is how a
   * susceptibility report groups its rows.
   *
   * Free text, deliberately not a value set: the list of antibiotic classes
   * is open-ended and a laboratory reporting a class this software had not
   * anticipated must not be blocked by a CHECK constraint. The entry screen
   * offers the common ones as suggestions rather than as the only choices.
   */
  @Column({ name: "antibiotic_class", type: "varchar", length: 100, nullable: true })
  antibioticClass!: string | null;

  @Column({ name: "description", type: "text", nullable: true })
  description!: string | null;

  /** Ordering within a class on the susceptibility grid and the report. */
  @Column({ name: "display_order", type: "integer", default: 0 })
  displayOrder!: number;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;
}
