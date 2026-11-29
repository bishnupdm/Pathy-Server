import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity, MONEY_COLUMN } from "../../database/entities/columns.js";
import type { RecordStatus } from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * A bundle of tests sold at one price (docs/DATABASE.md §15).
 *
 * As with `tests`, `price` is the current catalogue price. What an order was
 * billed is snapshotted on the order item (docs/DATABASE.md §43).
 */
@Entity("packages")
@Index("uq_packages_tenant_code", ["tenantId", "code"], { unique: true })
@Index("ix_packages_tenant", ["tenantId"])
export class Package extends BaseEntity {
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

  @Column({ name: "price", ...MONEY_COLUMN, default: 0 })
  price!: string;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;
}
