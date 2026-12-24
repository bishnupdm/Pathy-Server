import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { AccountStatus } from "../../database/entities/status.js";
import { User } from "../../users/entities/user.entity.js";
import { Tenant } from "./tenant.entity.js";

/**
 * The link that grants a user access to a tenant (docs/DATABASE.md §6).
 *
 * This row — not the session, and never a value supplied by the client — is
 * what the server reads to establish tenant context
 * (docs/MULTI_TENANCY.md §7). Revoking it revokes access without touching the
 * user's global identity or their membership of any other laboratory.
 */
@Entity("tenant_memberships")
@Index("uq_tenant_memberships_tenant_user", ["tenantId", "userId"], { unique: true })
@Index("ix_tenant_memberships_user", ["userId"])
export class TenantMembership extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "user_id", type: "uuid" })
  userId!: string;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "user_id" })
  user!: User;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: AccountStatus;

  /**
   * Whether this membership owns the laboratory account.
   *
   * One per tenant, enforced by a partial unique index
   * (`uq_tenant_memberships_owner`). The owner holds **every** permission in
   * the catalogue, resolved from this column on each request rather than
   * from their role grants, and their access cannot be withdrawn or edited
   * by anybody — `MembersService` and `RolesService` both refuse. The
   * `Account owner` role beside it is the label an administrator reads; this
   * is what confers the authority, because nothing may be gated on a role's
   * name (migration `AccountOwner1760198400000`).
   */
  @Column({ name: "is_owner", type: "boolean", default: false })
  isOwner!: boolean;
}
