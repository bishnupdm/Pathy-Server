import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import type { Relation } from "typeorm";

import type { ResultStatus } from "../../database/entities/status.js";
import { User } from "../../users/entities/user.entity.js";
import { NarrativeResult } from "./narrative-result.entity.js";

/**
 * What a narrative report said, each time it was stated
 * (docs/DATABASE.md §25.2).
 *
 * The four sections again, frozen. Plain columns rather than the snapshot
 * `micro_result_versions` needs: a narrative *is* four pieces of text, so
 * there is nothing here that a column cannot hold.
 *
 * Append-only, never overwritten, and — like every version table here — not
 * written at verification. Verification changes who stands behind a report,
 * not what it says.
 */
@Entity("narrative_result_versions")
@Index("uq_narrative_result_versions_result_number", ["narrativeResultId", "versionNumber"], {
  unique: true,
})
@Index("ix_narrative_result_versions_tenant", ["tenantId"])
export class NarrativeResultVersion {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "narrative_result_id", type: "uuid" })
  narrativeResultId!: string;

  @ManyToOne(() => NarrativeResult, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "narrative_result_id" })
  narrativeResult!: Relation<NarrativeResult>;

  @Column({ name: "version_number", type: "integer" })
  versionNumber!: number;

  @Column({ name: "gross_description", type: "text", nullable: true })
  grossDescription!: string | null;

  @Column({ name: "microscopy", type: "text", nullable: true })
  microscopy!: string | null;

  @Column({ name: "impression", type: "text", nullable: true })
  impression!: string | null;

  @Column({ name: "note", type: "text", nullable: true })
  note!: string | null;

  @Column({ name: "status", type: "varchar", length: 20 })
  status!: ResultStatus;

  @Column({ name: "reason", type: "text", nullable: true })
  reason!: string | null;

  @Column({ name: "created_by", type: "uuid", nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "created_by" })
  author!: User | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;
}
