import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";

/**
 * Which branches a tenant membership may access
 * (docs/DATABASE.md §6, docs/MULTI_TENANCY.md §11).
 *
 * Tenant access and branch access are separate grants: holding a membership
 * says which laboratory a user belongs to, and these rows say which of its
 * locations they may work in.
 *
 * Both sides are tenant-owned, so — as with `membership_roles` — `tenant_id`
 * is carried here to let the migration enforce the pairing with composite
 * foreign keys (docs/DATABASE.md §40).
 */
@Entity("branch_memberships")
@Index("uq_branch_memberships_membership_branch", ["membershipId", "branchId"], { unique: true })
@Index("ix_branch_memberships_branch", ["branchId"])
@Index("ix_branch_memberships_tenant", ["tenantId"])
export class BranchMembership extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "membership_id", type: "uuid" })
  membershipId!: string;

  @Column({ name: "branch_id", type: "uuid" })
  branchId!: string;
}
