import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * A named bundle of permissions, defined per tenant (docs/DATABASE.md §6).
 *
 * Roles are tenant-owned so one laboratory can define "Verifier" differently
 * from another without either seeing the other's configuration.
 */
@Entity("roles")
@Index("uq_roles_tenant_name", ["tenantId", "name"], { unique: true })
@Index("ix_roles_tenant", ["tenantId"])
export class Role extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "name", type: "varchar", length: 100 })
  name!: string;

  @Column({ name: "description", type: "text", nullable: true })
  description!: string | null;
}
