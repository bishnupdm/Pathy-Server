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

import type {
  CultureResult,
  ResultStatus,
  Susceptibility,
} from "../../database/entities/status.js";
import { User } from "../../users/entities/user.entity.js";
import { MicroResult } from "./micro-result.entity.js";

/** One isolate as a version froze it — names, not ids, because it is read. */
export interface IsolateSnapshot {
  organismId: string;
  organismName: string;
  organismCode: string;
  colonyCount: string | null;
  note: string | null;
  susceptibilities: {
    antibioticId: string;
    antibioticName: string;
    antibioticCode: string;
    interpretation: Susceptibility;
    mic: string | null;
  }[];
}

/**
 * What a culture said, each time it was stated (docs/DATABASE.md §25.1).
 *
 * The same contract `result_versions` carries (§26): a row per statement or
 * withdrawal, never one at verification, append-only, and never overwritten.
 *
 * ## Why the grid is `jsonb` here and tables everywhere else
 *
 * What a culture *says* is the whole grid, so a version row carrying only
 * "growth, 10^5 CFU/mL" would not record what was superseded. The
 * alternative was two more child tables per version — joined by nothing and
 * read by nothing. This history is read as a **document**: in an audit, or
 * to show what an amendment changed. It is never filtered by organism or
 * antibiotic, and a released report is reproduced from the PDF Phase 12.1
 * stores rather than by re-querying this.
 *
 * The snapshot carries organism and antibiotic **names as well as ids**,
 * because that is what makes it readable without joining back to masters
 * whose rows may since have been retired.
 *
 * It is built by the server from rows it has just read back. No client
 * input reaches it.
 */
@Entity("micro_result_versions")
@Index("uq_micro_result_versions_result_number", ["microResultId", "versionNumber"], {
  unique: true,
})
@Index("ix_micro_result_versions_tenant", ["tenantId"])
export class MicroResultVersion {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "micro_result_id", type: "uuid" })
  microResultId!: string;

  @ManyToOne(() => MicroResult, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "micro_result_id" })
  microResult!: Relation<MicroResult>;

  /** Dense from 1, matching the `version` the culture held when written. */
  @Column({ name: "version_number", type: "integer" })
  versionNumber!: number;

  @Column({ name: "culture_result", type: "varchar", length: 20, nullable: true })
  cultureResult!: CultureResult | null;

  @Column({ name: "colony_count", type: "varchar", length: 100, nullable: true })
  colonyCount!: string | null;

  @Column({ name: "note", type: "text", nullable: true })
  note!: string | null;

  @Column({ name: "isolates", type: "jsonb", default: () => `'[]'::jsonb` })
  isolates!: IsolateSnapshot[];

  /** The status this version reached — see the note on `ResultVersion`. */
  @Column({ name: "status", type: "varchar", length: 20 })
  status!: ResultStatus;

  /** Why it changed. Null on the first version. */
  @Column({ name: "reason", type: "text", nullable: true })
  reason!: string | null;

  @Column({ name: "created_by", type: "uuid", nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "created_by" })
  author!: User | null;

  /** Append-only, so there is no `updated_at` — as `result_versions` is. */
  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;
}
