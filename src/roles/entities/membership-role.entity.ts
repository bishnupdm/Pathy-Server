import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";

/**
 * Which roles a tenant membership holds (docs/DATABASE.md §6).
 *
 * Both sides are tenant-owned, so this join is a place a cross-tenant
 * reference could be created — Tenant A's membership pointed at Tenant B's
 * role. `tenant_id` is carried here so the migration can declare composite
 * foreign keys `(membership_id, tenant_id)` and `(role_id, tenant_id)`,
 * making that pairing impossible in the database rather than merely
 * discouraged in application code (docs/DATABASE.md §40).
 */
@Entity("membership_roles")
@Index("uq_membership_roles_membership_role", ["membershipId", "roleId"], { unique: true })
@Index("ix_membership_roles_role", ["roleId"])
@Index("ix_membership_roles_tenant", ["tenantId"])
export class MembershipRole extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "membership_id", type: "uuid" })
  membershipId!: string;

  @Column({ name: "role_id", type: "uuid" })
  roleId!: string;
}
