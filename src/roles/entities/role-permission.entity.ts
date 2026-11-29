import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";

/**
 * Which global permissions a tenant's role grants (docs/DATABASE.md §6).
 *
 * No `tenant_id`: the role side is already tenant-scoped and the permission
 * side is global, so there is no pair of rows here that could cross a tenant
 * boundary (docs/DATABASE.md §7 — scope inherited safely through the parent).
 *
 * Foreign keys are declared in the migration, which cascades deletes from
 * `roles` — removing a role should remove its grants, not strand them.
 */
@Entity("role_permissions")
@Index("uq_role_permissions_role_permission", ["roleId", "permissionId"], { unique: true })
@Index("ix_role_permissions_permission", ["permissionId"])
export class RolePermission extends BaseEntity {
  @Column({ name: "role_id", type: "uuid" })
  roleId!: string;

  @Column({ name: "permission_id", type: "uuid" })
  permissionId!: string;
}
