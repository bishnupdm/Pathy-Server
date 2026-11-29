import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { RecordStatus } from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * A referring or consulting doctor, as recorded by one laboratory
 * (docs/DATABASE.md §14).
 *
 * Tenant-owned rather than global: each laboratory maintains its own
 * referrer list, and two laboratories recording the same physician are
 * keeping separate records of them.
 *
 * `registration_number` is unique within the tenant when present, which is
 * what stops the same referrer being entered twice. It is nullable because
 * not every referrer's number is known at the point of registration — a
 * partial unique index enforces the constraint only on rows that have one.
 */
@Entity("doctors")
@Index("ix_doctors_tenant", ["tenantId"])
@Index("ix_doctors_name", ["tenantId", "name"])
export class Doctor extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  @Column({ name: "registration_number", type: "varchar", length: 100, nullable: true })
  registrationNumber!: string | null;

  @Column({ name: "specialization", type: "varchar", length: 150, nullable: true })
  specialization!: string | null;

  @Column({ name: "phone", type: "varchar", length: 30, nullable: true })
  phone!: string | null;

  @Column({ name: "email", type: "varchar", length: 255, nullable: true })
  email!: string | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;
}
