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

import { User } from "../../users/entities/user.entity.js";
import type { TemplateSnapshot } from "../document-chrome.js";
import { DocumentTemplate } from "./document-template.entity.js";

/**
 * What a template said, each time it was saved
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.3).
 *
 * ## Why an issued document needs this
 *
 * `bill.service.ts` argues, correctly, that a bill needs no stored PDF: its
 * figures are generated columns and a SQL sum over rows that are themselves
 * immutable, so re-rendering reproduces it. **That argument covers the
 * figures and not the paper.** The moment a template decides the layout,
 * re-rendering last month's bill under this month's template produces a
 * document that does not match the one the patient was handed — and a
 * cashier asked about it six weeks later is looking at two different
 * things.
 *
 * So the template is versioned instead of the document. `invoices` and
 * `payments` each stamp the version that was in force when they were
 * issued, and re-rendering reads it. The figures stay live from the ledger,
 * which is what that argument was protecting, and the appearance stays
 * fixed, which is what it did not cover.
 *
 * A report needs none of this — `report_versions.content` holds the whole
 * design it was made with — and stamping one would be a second, weaker
 * answer to a question already settled. The stamp is on the two
 * financial documents only.
 *
 * ## Why the snapshot is `jsonb`
 *
 * The same argument `docs/DATABASE.md` §25.1 makes for
 * `micro_result_versions.isolates`, not an analogy to it: this is a frozen
 * document read by one code path to reproduce a rendering, and **nothing
 * looks inside it**. No report filters on it, no index covers it, no join
 * reaches into it; stamping a bill compares it whole. The alternative is a mirror of fifty-odd columns that
 * has to be altered in lockstep with the live table for ever, where the
 * first omission silently rewrites history rather than failing.
 *
 * It holds the **resolved** chrome — the template's own columns with the
 * branding already folded in — so reproducing a document needs no
 * inheritance logic and cannot be changed by editing the branding later.
 *
 * Images are held as **file ids, not bytes**. Inlining megabytes of base64
 * into every version would make this table the largest in the schema, and
 * the ids are stable because a template image is **never deleted when it is
 * replaced** (`DocumentTemplatesService.setImage` — the one place that
 * rule lives).
 *
 * ## Append-only
 *
 * No `updated_at`. A version is written once and never edited; a change is
 * a further version. The same shape as `report_versions` and
 * `result_versions`.
 */
@Entity("document_template_versions")
@Index("uq_document_template_versions_number", ["templateId", "versionNumber"], { unique: true })
@Index("ix_document_template_versions_tenant", ["tenantId"])
export class DocumentTemplateVersion {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @Column({ name: "template_id", type: "uuid" })
  templateId!: string;

  @ManyToOne(() => DocumentTemplate, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "template_id" })
  template!: Relation<DocumentTemplate>;

  /** Dense from 1. */
  @Column({ name: "version_number", type: "integer" })
  versionNumber!: number;

  /** The resolved chrome, frozen. See the note above before adding a second. */
  @Column({ name: "snapshot", type: "jsonb" })
  snapshot!: TemplateSnapshot;

  /** Null for a version written by a migration or a default, not a person. */
  @Column({ name: "created_by", type: "uuid", nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: "RESTRICT", nullable: true })
  @JoinColumn({ name: "created_by" })
  author!: Relation<User> | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;
}
