import { Column, Entity, Index } from "typeorm";

import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { DocumentFont } from "../document-types.js";

/**
 * Who the laboratory is, once, for every document it issues
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.2).
 *
 * ## Why this is tenant-scoped when `branches` already carries an identity
 *
 * It does, and those columns stay exactly where they are. `branches`
 * carries what a *location* prints — its own address, its own legal name,
 * its own accreditation number — and a laboratory with three branches
 * genuinely has three of those. What it does not have is three logos, three
 * taglines and three brand colours, and making an administrator enter the
 * same mark three times is how two of them end up out of date.
 *
 * So this is the **default** and the branch columns are the **override**:
 * `BrandingService.resolve` reads a branch's value where it has one and
 * falls back here otherwise. That is why this migration moves no data and
 * changes nothing about `/settings/report-identity`'s behaviour — a
 * laboratory that had filled the branch in keeps printing exactly what it
 * printed.
 *
 * ## One row per tenant
 *
 * `uq_lab_branding_tenant` is unique on `tenant_id` alone, which makes this
 * a singleton rather than a list. `BrandingService.find` creates it on
 * first read, so no caller has to decide whether it exists.
 */
@Entity("lab_branding")
@Index("uq_lab_branding_tenant", ["tenantId"], { unique: true })
export class LabBranding extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  // --- Identity ------------------------------------------------------------

  /**
   * What the laboratory calls itself on a document.
   *
   * Null until configured, and a document falls back to the branch's legal
   * name and then to the branch name — never to an empty head. Printing
   * nothing where the laboratory's name belongs is worse than printing the
   * internal one.
   */
  @Column({ name: "name", type: "varchar", length: 200, nullable: true })
  name!: string | null;

  @Column({ name: "tagline", type: "varchar", length: 200, nullable: true })
  tagline!: string | null;

  /**
   * The primary mark, embedded into a rendered document as a data URI.
   *
   * A composite foreign key onto `files (id, tenant_id)` — the direction
   * integrity runs, since `files.entity_id` is polymorphic (§29).
   */
  @Column({ name: "logo_file_id", type: "uuid", nullable: true })
  logoFileId!: string | null;

  /**
   * A second mark, for the laboratory that prints an accreditation badge or
   * a group logo beside its own.
   *
   * Deliberately not a list. Two is what a header band has room for at any
   * readable size, and a repeating group would be a layout nobody can
   * preview.
   */
  @Column({ name: "secondary_logo_file_id", type: "uuid", nullable: true })
  secondaryLogoFileId!: string | null;

  /** CIN, UDYAM, a shop-and-establishment number — whatever the law asks for. */
  @Column({ name: "registration_number", type: "varchar", length: 100, nullable: true })
  registrationNumber!: string | null;

  // --- Contact -------------------------------------------------------------

  @Column({ name: "phone", type: "varchar", length: 60, nullable: true })
  phone!: string | null;

  @Column({ name: "email", type: "varchar", length: 255, nullable: true })
  email!: string | null;

  @Column({ name: "address", type: "text", nullable: true })
  address!: string | null;

  @Column({ name: "website", type: "varchar", length: 255, nullable: true })
  website!: string | null;

  // --- Palette and type ----------------------------------------------------

  /**
   * `#rrggbb`, lower case, or null for the document's built-in ink.
   *
   * A CHECK constraint enforces the shape rather than trusting the service,
   * because the value is interpolated into a stylesheet a browser renders.
   */
  @Column({ name: "primary_color", type: "varchar", length: 7, nullable: true })
  primaryColor!: string | null;

  @Column({ name: "secondary_color", type: "varchar", length: 7, nullable: true })
  secondaryColor!: string | null;

  /**
   * The brand accent — the curve, the icon discs, the badge rules.
   *
   * A fourth ink rather than a reuse of `secondary_color`, which is muted
   * *text* and is read as such by both renderers. A laboratory should not
   * have to choose between legible small print and the colour of its own
   * banding.
   */
  @Column({ name: "accent_color", type: "varchar", length: 7, nullable: true })
  accentColor!: string | null;

  @Column({ name: "text_color", type: "varchar", length: 7, nullable: true })
  textColor!: string | null;

  /** One of `DOCUMENT_FONTS`. Every stack is already on the machine. */
  @Column({ name: "font_family", type: "varchar", length: 20, default: "HELVETICA" })
  fontFamily!: DocumentFont;

  @Column(VERSION_COLUMN)
  version!: number;
}
