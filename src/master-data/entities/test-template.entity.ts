import { Column, Entity, Index } from "typeorm";

import { BaseEntity } from "../../database/entities/columns.js";
import type { TestTemplateKind } from "../../database/entities/status.js";

/**
 * A block of report prose a technician can insert when entering a result
 * (docs/PHASES.md Phase 11.1).
 *
 * Nested under a test, like parameters and for the same reason: an
 * interpretation of "TSH 8.4" means nothing detached from the test it
 * interprets, and the parent is what establishes tenant ownership.
 *
 * ## Why this is copied, not referenced
 *
 * When Phase 11.2 applies a template it **copies the text into the result**.
 * A result says what was reported, and a released report reprinted years
 * later must render identically (docs/DATABASE.md §43, docs/PRD.md §18) —
 * so a result pointing at a template row would silently change meaning the
 * next time somebody edited the wording here.
 *
 * That is also why this table needs no `status`: nothing references a
 * template once it has been used, so editing or deleting one is safe and
 * retirement would be ceremony with no referent.
 */
@Entity("test_templates")
@Index("ix_test_templates_test", ["tenantId", "testId", "kind", "displayOrder"])
@Index("ix_test_templates_tenant", ["tenantId"])
export class TestTemplate extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "test_id", type: "uuid" })
  testId!: string;

  /**
   * Where a report prints this: an `INTERPRETATION` sits under the values it
   * explains, a `COMMENT` at the foot.
   */
  @Column({ name: "kind", type: "varchar", length: 20, default: "INTERPRETATION" })
  kind!: TestTemplateKind;

  /** What the technician picks from a list — never printed on the report. */
  @Column({ name: "title", type: "varchar", length: 200 })
  title!: string;

  /**
   * The prose itself. Plain text with explicit paragraph breaks, never
   * rich-text markup — the same rule narrative results are held to, and for
   * the same reason: an editor's markup is not a stable format to promise a
   * report against in ten years (docs/PHASES.md Phase 11.4).
   */
  @Column({ name: "body", type: "text" })
  body!: string;

  @Column({ name: "display_order", type: "integer", default: 0 })
  displayOrder!: number;
}
