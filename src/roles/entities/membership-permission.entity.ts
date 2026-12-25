import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";

/**
 * What one member may do — granted directly, not through a role
 * (docs/DATABASE.md §6.1).
 *
 * This replaced role grants as the authority a request resolves
 * (`PermissionService.permissionsFor`). A laboratory configures each
 * employee individually: there is no "Technician" whose definition somebody
 * has to agree with, and no second person silently re-permissioned when a
 * role is edited.
 *
 * The membership is tenant-owned and `permissions` is global, so only one
 * side can cross a tenant boundary — `tenant_id` is carried here for the
 * composite foreign key `(membership_id, tenant_id)` that makes a grant
 * against another laboratory's member impossible in the database rather
 * than merely discouraged in code (docs/DATABASE.md §40). The permission
 * side is `ON DELETE RESTRICT`: a code in the catalogue that something has
 * been granted cannot be removed from under it.
 */
@Entity("membership_permissions")
@Index("uq_membership_permissions_membership_permission", ["membershipId", "permissionId"], {
  unique: true,
})
@Index("ix_membership_permissions_permission", ["permissionId"])
@Index("ix_membership_permissions_tenant", ["tenantId"])
export class MembershipPermission extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "membership_id", type: "uuid" })
  membershipId!: string;

  @Column({ name: "permission_id", type: "uuid" })
  permissionId!: string;
}
