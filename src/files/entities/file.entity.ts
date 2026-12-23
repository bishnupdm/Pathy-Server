import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";

import { Tenant } from "../../tenant/entities/tenant.entity.js";

/**
 * What a stored blob is attached to (docs/DATABASE.md §29).
 *
 * `REPORT` was unused until Phase 12.2 and listed because this table exists
 * for it — see the migration.
 *
 * The last three belong to document templates
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD). They are separate kinds rather than
 * a reuse of `BRANCH_LETTERHEAD` because they are attached to different
 * things and governed by a different rule: a letterhead is replaced and the
 * old one deleted, while a template image is replaced and the old one
 * **kept**, since a `document_template_versions` snapshot may still name it.
 */
export const FILE_ENTITY_TYPES = [
  "BRANCH_LETTERHEAD",
  "SIGNATORY_SIGNATURE",
  "REPORT",
  "TENANT_LOGO",
  "DOCUMENT_HEADER",
  "DOCUMENT_FOOTER",
  "DOCUMENT_PAGE",
] as const;
export type FileEntityType = (typeof FILE_ENTITY_TYPES)[number];

/**
 * One stored object — an uploaded letterhead, a signature image, a
 * generated report PDF (docs/DATABASE.md §29, docs/PHASES.md Phase 12.1).
 *
 * ## The row is the record; the bytes are somewhere else
 *
 * `storage_provider` and `storage_key` say where. The provider is named in
 * configuration and sits behind one interface, so moving a deployment from
 * local disk to object storage changes a setting and adds a class — not
 * anything that stores or reads a file.
 *
 * ## Why there is no foreign key on `entity_id`
 *
 * It is polymorphic: there is no single table to reference. Integrity runs
 * the other way — `branches.letterhead_file_id` and
 * `report_signatories.signature_file_id` each carry a real composite key
 * onto `(id, tenant_id)` here, which is what stops one laboratory's
 * letterhead reaching another's report. These two columns are housekeeping.
 *
 * ## Append-only
 *
 * No `updated_at`, for the same reason `sample_events` has none: a stored
 * object is written once. Replacing a letterhead stores a new row and
 * repoints the branch at it; the old row stays until something deliberately
 * removes it.
 */
@Entity("files")
@Index("ix_files_tenant", ["tenantId"])
@Index("ix_files_entity", ["tenantId", "entityType", "entityId"])
export class StoredFile {
  @PrimaryGeneratedColumn("uuid", { name: "id" })
  id!: string;

  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: "RESTRICT", nullable: false })
  @JoinColumn({ name: "tenant_id" })
  tenant!: Tenant;

  @Column({ name: "entity_type", type: "varchar", length: 40 })
  entityType!: FileEntityType;

  @Column({ name: "entity_id", type: "uuid" })
  entityId!: string;

  @Column({ name: "storage_provider", type: "varchar", length: 30 })
  storageProvider!: string;

  /**
   * Where the provider put it. Built by the server from ids it minted —
   * no part of it comes from a client, and the tenant segment is for a
   * human reading a bucket listing rather than a security boundary
   * (docs/MULTI_TENANCY.md §23).
   */
  @Column({ name: "storage_key", type: "text" })
  storageKey!: string;

  @Column({ name: "mime_type", type: "varchar", length: 120 })
  mimeType!: string;

  /**
   * Bytes. `bigint` arrives from TypeORM as a **string**, like every other
   * 64-bit number here, and nothing parses it to add it up.
   */
  @Column({ name: "size", type: "bigint" })
  size!: string;

  /** SHA-256 of the stored bytes, lower-case hex. A CHECK enforces the shape. */
  @Column({ name: "checksum", type: "varchar", length: 64 })
  checksum!: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;
}
