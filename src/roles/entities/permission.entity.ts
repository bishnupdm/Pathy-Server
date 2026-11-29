import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";

/**
 * A platform-wide capability definition (docs/DATABASE.md §6).
 *
 * Permissions are global, not tenant-owned: the set of things the software
 * can do is a property of the software. A tenant chooses which of them its
 * roles grant, and that choice is `role_permissions`.
 *
 * `code` is the contract the authorisation layer checks in Phase 5 — for
 * example `patient:create`. Renaming one silently widens or narrows access,
 * so codes are added, never edited.
 */
@Entity("permissions")
@Index("uq_permissions_code", ["code"], { unique: true })
export class Permission extends BaseEntity {
  @Column({ name: "code", type: "varchar", length: 100 })
  code!: string;

  @Column({ name: "description", type: "text", nullable: true })
  description!: string | null;
}
