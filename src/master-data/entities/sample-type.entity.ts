import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { RecordStatus } from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * Tenant-owned laboratory configuration (docs/DATABASE.md §7).
 *
 * `code` is unique within the tenant, never globally — two laboratories may
 * both use "BIO" and neither may see the other's
 * (docs/MULTI_TENANCY.md §10).
 *
 * Retired configuration is marked `INACTIVE` rather than deleted: historical
 * orders and results must keep resolving the record they were created against
 * (docs/DATABASE.md §43).
 */
@Entity("sample_types")
@Index("uq_sample_types_tenant_code", ["tenantId", "code"], { unique: true })
@Index("ix_sample_types_tenant", ["tenantId"])
export class SampleType extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  @Column({ name: "code", type: "varchar", length: 50 })
  code!: string;

  @Column({ name: "description", type: "text", nullable: true })
  description!: string | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;
}
