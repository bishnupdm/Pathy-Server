import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from "typeorm";
import type { Relation } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import { Organism } from "../../master-data/entities/organism.entity.js";
import { MicroResult } from "./micro-result.entity.js";
import { MicroSusceptibility } from "./micro-susceptibility.entity.js";

/**
 * One organism isolated from a culture (docs/DATABASE.md §25.1,
 * docs/PHASES.md Phase 11.3 — "one row per isolated organism").
 *
 * The organism is **pointed at, not copied**, which is the opposite of how
 * a template is applied. A template is copied because somebody may edit its
 * wording; the organism master is a controlled vocabulary whose rows are
 * retired rather than deleted (`ON DELETE RESTRICT`), so a culture reported
 * in 2026 still names exactly what it named — the same reasoning §25 gives
 * for pointing at a reference range.
 *
 * `Relation<T>` on the two relations that close a cycle: `MicroResult`
 * imports this file and this file imports it back, and a bare class
 * annotation emits an eager `design:type` reference that throws under ESM
 * for whichever of the pair loses the import race (see `OrderItem.order`).
 */
@Entity("micro_isolates")
@Index("uq_micro_isolates_result_organism", ["microResultId", "organismId"], { unique: true })
@Index("ix_micro_isolates_tenant", ["tenantId"])
export class MicroIsolate extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "micro_result_id", type: "uuid" })
  microResultId!: string;

  @ManyToOne(() => MicroResult, (result) => result.isolates, {
    onDelete: "CASCADE",
    nullable: false,
  })
  @JoinColumn({ name: "micro_result_id" })
  microResult!: Relation<MicroResult>;

  @Column({ name: "organism_id", type: "uuid" })
  organismId!: string;

  @ManyToOne(() => Organism, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "organism_id" })
  organism!: Organism;

  /** How much of *this* organism grew, where the laboratory counted it. */
  @Column({ name: "colony_count", type: "varchar", length: 100, nullable: true })
  colonyCount!: string | null;

  @Column({ name: "note", type: "text", nullable: true })
  note!: string | null;

  /** The order the isolates print in. A culture rarely has more than three. */
  @Column({ name: "display_order", type: "integer", default: 0 })
  displayOrder!: number;

  @OneToMany(() => MicroSusceptibility, (susceptibility) => susceptibility.isolate)
  susceptibilities!: Relation<MicroSusceptibility>[];
}
