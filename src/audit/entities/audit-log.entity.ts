import { Column, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

import type { AuditChanges } from "../audit-changes.js";

/**
 * One thing somebody did (docs/DATABASE.md §49).
 *
 * Append-only: a trigger refuses UPDATE and DELETE. The actor and the record
 * are named as well as keyed, so an entry still reads after either is renamed.
 */
@Entity("audit_logs")
@Index("ix_audit_logs_tenant_created", ["tenantId", "createdAt"])
@Index("ix_audit_logs_entity", ["tenantId", "entity", "entityId"])
export class AuditLog {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "branch_id", type: "uuid", nullable: true })
  branchId!: string | null;

  @Column({ name: "user_id", type: "uuid", nullable: true })
  userId!: string | null;

  @Column({ name: "actor_name", type: "varchar", length: 200 })
  actorName!: string;

  @Column({ name: "entity", type: "varchar", length: 40 })
  entity!: string;

  @Column({ name: "entity_id", type: "uuid", nullable: true })
  entityId!: string | null;

  @Column({ name: "entity_label", type: "varchar", length: 300, nullable: true })
  entityLabel!: string | null;

  @Column({ name: "action", type: "varchar", length: 80 })
  action!: string;

  /** Frozen evidence, read whole and never queried — the §25.1 argument. */
  @Column({ name: "changes", type: "jsonb", nullable: true })
  changes!: AuditChanges | null;

  @Column({ name: "request_id", type: "varchar", length: 100, nullable: true })
  requestId!: string | null;

  @Column({ name: "ip_address", type: "varchar", length: 45, nullable: true })
  ipAddress!: string | null;

  @Column({ name: "user_agent", type: "varchar", length: 400, nullable: true })
  userAgent!: string | null;

  @Column({ name: "created_at", type: "timestamptz", default: () => "now()" })
  createdAt!: Date;
}
