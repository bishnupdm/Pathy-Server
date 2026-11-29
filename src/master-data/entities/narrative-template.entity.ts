import { Column, Entity, Index, JoinColumn, ManyToOne } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { RecordStatus } from "../../database/entities/status.js";
import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * A starting point for a histopathology or cytology report
 * (docs/PHASES.md Phase 11.1, §11.4).
 *
 * Keyed on the **specimen type**, not the test, because that is how a
 * pathologist reaches for one: the template for a gastric biopsy is the
 * same whatever the test was ordered as. `sample_type_id` is nullable so a
 * laboratory can keep general-purpose templates that suit any specimen.
 *
 * The four text fields are the four sections Phase 11.4 names, so a template
 * drops straight into a narrative result without any mapping step. They are
 * plain text with explicit paragraph breaks — not rich text, because a
 * released report has to render identically years later and an editor's
 * markup is not a stable format to promise that against.
 *
 * Applied by copying, exactly as `TestTemplate` is: a narrative result that
 * pointed back here would change wording whenever this row was edited.
 */
@Entity("narrative_templates")
@Index("uq_narrative_templates_tenant_code", ["tenantId", "code"], { unique: true })
@Index("ix_narrative_templates_tenant", ["tenantId"])
@Index("ix_narrative_templates_sample_type", ["tenantId", "sampleTypeId"])
export class NarrativeTemplate extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  /** Null means the template suits any specimen. */
  @Column({ name: "sample_type_id", type: "uuid", nullable: true })
  sampleTypeId!: string | null;

  @Column({ name: "name", type: "varchar", length: 200 })
  name!: string;

  @Column({ name: "code", type: "varchar", length: 50 })
  code!: string;

  @Column({ name: "gross_description", type: "text", nullable: true })
  grossDescription!: string | null;

  @Column({ name: "microscopy", type: "text", nullable: true })
  microscopy!: string | null;

  @Column({ name: "impression", type: "text", nullable: true })
  impression!: string | null;

  @Column({ name: "note", type: "text", nullable: true })
  note!: string | null;

  @Column({ name: "description", type: "text", nullable: true })
  description!: string | null;

  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;
}
