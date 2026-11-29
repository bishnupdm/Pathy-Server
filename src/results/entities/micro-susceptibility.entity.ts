import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { Susceptibility } from "../../database/entities/status.js";
import { Antibiotic } from "../../master-data/entities/antibiotic.entity.js";
import { MicroIsolate } from "./micro-isolate.entity.js";

/**
 * One cell of the susceptibility grid: how one isolate answered one
 * antibiotic (docs/DATABASE.md §25.1, docs/PHASES.md Phase 11.3).
 *
 * The grid is isolate × antibiotic, so this is the crossing. A unique index
 * on the pair keeps it a grid: two answers about one drug is not a finding,
 * it is a keying error.
 *
 * A missing row means the drug was not tested — which is a real and common
 * statement, and different from an organism that was resistant to it. The
 * grid is deliberately sparse rather than filled with a fourth "not tested"
 * interpretation.
 */
@Entity("micro_susceptibilities")
@Index("uq_micro_susceptibilities_isolate_antibiotic", ["microIsolateId", "antibioticId"], {
  unique: true,
})
@Index("ix_micro_susceptibilities_tenant", ["tenantId"])
export class MicroSusceptibility extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "micro_isolate_id", type: "uuid" })
  microIsolateId!: string;

  @ManyToOne(() => MicroIsolate, (isolate) => isolate.susceptibilities, {
    onDelete: "CASCADE",
    nullable: false,
  })
  @JoinColumn({ name: "micro_isolate_id" })
  isolate!: Relation<MicroIsolate>;

  @Column({ name: "antibiotic_id", type: "uuid" })
  antibioticId!: string;

  @ManyToOne(() => Antibiotic, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "antibiotic_id" })
  antibiotic!: Antibiotic;

  @Column({ name: "interpretation", type: "varchar", length: 20 })
  interpretation!: Susceptibility;

  /**
   * The minimum inhibitory concentration, where one was measured.
   *
   * Text, not NUMERIC. An MIC is reported as `≤0.5`, `>16` or `2`: the
   * inequality is part of the measurement, and nothing in this system
   * computes with it. That is not the money rule being bent — it is a
   * value that is not a number.
   */
  @Column({ name: "mic", type: "varchar", length: 50, nullable: true })
  mic!: string | null;
}
