import { Column, Entity, Index } from "typeorm";

import { BaseEntity, VERSION_COLUMN } from "../../database/entities/columns.js";
import type { RecordStatus } from "../../database/entities/status.js";
import type {
  Alignment,
  ChromeMode,
  DesignHeaderMode,
  DocumentTheme,
  DocumentType,
  HeaderLayout,
  ImageFit,
  PageSize,
} from "../document-types.js";

/**
 * How one kind of document is laid out
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.2, docs/API.md §22).
 *
 * ## Tenant default, branch override
 *
 * `branch_id IS NULL` is the laboratory's default for this document type;
 * a row with a branch is that branch's override of it. Two partial unique
 * indexes keep both shapes singular — one default per type, one override
 * per branch per type — so "which template applies here" always has exactly
 * one answer and `DocumentTemplatesService.resolve` never has to pick.
 *
 * A branch with no override is not a branch with no template: it inherits
 * the default, and deleting its override restores the inheritance rather
 * than leaving it bare.
 *
 * ## Why these are columns and not a settings document
 *
 * Every one of them is a named, typed, constrained setting that something
 * reads by name. A blob would move the constraints out of the database and
 * into whichever service remembered to apply them, and the first thing to
 * go wrong would be a height a preview renders and a printer cannot. The
 * schema's one `jsonb` column is `micro_result_versions.isolates` and the
 * argument for it (docs/DATABASE.md §25.1) is that it is a frozen document
 * nothing queries — which is true of
 * `document_template_versions.snapshot` and is not true of this row.
 *
 * ## Columns that do not apply to every type
 *
 * `show_reference_ranges` means nothing on a receipt and
 * `show_department_totals` means nothing on a report. They are stored for
 * every row anyway, at their defaults, and each renderer reads only what
 * its own document has. The alternative — three tables with three
 * overlapping halves — would mean three migrations every time the shared
 * chrome grew a setting, which is most of the time.
 */
@Entity("document_templates")
@Index("ix_document_templates_tenant", ["tenantId"])
export class DocumentTemplate extends BaseEntity {
  @Column({ name: "tenant_id", type: "uuid" })
  tenantId!: string;

  /** Null is the tenant-wide default; a branch id is that branch's override. */
  @Column({ name: "branch_id", type: "uuid", nullable: true })
  branchId!: string | null;

  @Column({ name: "document_type", type: "varchar", length: 20 })
  documentType!: DocumentType;

  /** What an administrator calls this template in the picker. */
  @Column({ name: "name", type: "varchar", length: 120 })
  name!: string;

  /**
   * An `INACTIVE` **override** is ignored and the tenant default applies —
   * which is how a branch stops overriding without losing what it had
   * configured. An inactive default is still used: there would be nothing
   * to fall back to, and a document with no template is not a thing this
   * system can print.
   */
  @Column({ name: "status", type: "varchar", length: 20, default: "ACTIVE" })
  status!: RecordStatus;

  /**
   * How a `BUILT` band is composed — see `DOCUMENT_THEMES`.
   *
   * New templates default to `CURVE`; every template that existed before
   * themes did was set to `CLASSIC` by the migration, so a laboratory that
   * had configured a typeset header does not find a curved teal band on
   * its reports because a default changed underneath it.
   */
  @Column({ name: "theme", type: "varchar", length: 20, default: "CURVE" })
  theme!: DocumentTheme;

  // --- Page ----------------------------------------------------------------

  @Column({ name: "page_size", type: "varchar", length: 4, default: "A4" })
  pageSize!: PageSize;

  @Column({ name: "margin_top_mm", type: "numeric", precision: 5, scale: 1, default: 12 })
  marginTopMm!: string;

  @Column({ name: "margin_right_mm", type: "numeric", precision: 5, scale: 1, default: 12 })
  marginRightMm!: string;

  @Column({ name: "margin_bottom_mm", type: "numeric", precision: 5, scale: 1, default: 12 })
  marginBottomMm!: string;

  @Column({ name: "margin_left_mm", type: "numeric", precision: 5, scale: 1, default: 12 })
  marginLeftMm!: string;

  // --- Header --------------------------------------------------------------

  @Column({ name: "header_mode", type: "varchar", length: 10, default: "BUILT" })
  headerMode!: ChromeMode;

  @Column({ name: "header_file_id", type: "uuid", nullable: true })
  headerFileId!: string | null;

  /**
   * The band reserved at the head of the page.
   *
   * Reserved rather than occupied: when `header_repeat` is on this becomes
   * the page's top margin and the header is painted into it, so body text
   * can never run under it. That is the whole of requirement 14's "no
   * overlap between content and footer", applied at the other end.
   */
  @Column({ name: "header_height_mm", type: "numeric", precision: 5, scale: 1, default: 30 })
  headerHeightMm!: string;

  /**
   * The whole-page letterhead, for `FULL_PAGE`.
   *
   * Its own column rather than a reuse of `header_file_id`: this artwork
   * is not a header, it is the page. A laboratory that has both keeps
   * both, and `band=HEADER` keeps meaning the band.
   */
  @Column({ name: "page_image_file_id", type: "uuid", nullable: true })
  pageImageFileId!: string | null;

  /**
   * The space a letterhead keeps clear, measured from the paper's edge.
   *
   * Its own pair rather than the band heights: borrowing those meant that
   * fitting a letterhead changed the design kept underneath it.
   */
  @Column({ name: "letterhead_top_mm", type: "numeric", precision: 5, scale: 1, default: 50 })
  letterheadTopMm!: string;

  @Column({ name: "letterhead_bottom_mm", type: "numeric", precision: 5, scale: 1, default: 38 })
  letterheadBottomMm!: string;

  /** The header to go back to when the letterhead is switched off. */
  @Column({ name: "design_header_mode", type: "varchar", length: 10, default: "BUILT" })
  designHeaderMode!: DesignHeaderMode;

  @Column({ name: "header_fit", type: "varchar", length: 10, default: "CONTAIN" })
  headerFit!: ImageFit;

  @Column({ name: "header_align", type: "varchar", length: 10, default: "CENTER" })
  headerAlign!: Alignment;

  @Column({ name: "header_layout", type: "varchar", length: 20, default: "LOGO_LEFT" })
  headerLayout!: HeaderLayout;

  @Column({ name: "header_show_logo", type: "boolean", default: true })
  headerShowLogo!: boolean;

  @Column({ name: "header_show_tagline", type: "boolean", default: true })
  headerShowTagline!: boolean;

  @Column({ name: "header_show_contact", type: "boolean", default: true })
  headerShowContact!: boolean;

  @Column({ name: "header_show_website", type: "boolean", default: true })
  headerShowWebsite!: boolean;

  @Column({ name: "header_show_address", type: "boolean", default: true })
  headerShowAddress!: boolean;

  /** Painted on every page rather than only the first. */
  @Column({ name: "header_repeat", type: "boolean", default: true })
  headerRepeat!: boolean;

  /** The rule under the header band. */
  @Column({ name: "header_rule", type: "boolean", default: true })
  headerRule!: boolean;

  // --- Footer --------------------------------------------------------------

  @Column({ name: "footer_mode", type: "varchar", length: 10, default: "BUILT" })
  footerMode!: ChromeMode;

  @Column({ name: "footer_file_id", type: "uuid", nullable: true })
  footerFileId!: string | null;

  @Column({ name: "footer_height_mm", type: "numeric", precision: 5, scale: 1, default: 18 })
  footerHeightMm!: string;

  @Column({ name: "footer_fit", type: "varchar", length: 10, default: "CONTAIN" })
  footerFit!: ImageFit;

  @Column({ name: "footer_align", type: "varchar", length: 10, default: "CENTER" })
  footerAlign!: Alignment;

  @Column({ name: "footer_show_contact", type: "boolean", default: false })
  footerShowContact!: boolean;

  @Column({ name: "footer_show_page_numbers", type: "boolean", default: true })
  footerShowPageNumbers!: boolean;

  @Column({ name: "footer_repeat", type: "boolean", default: true })
  footerRepeat!: boolean;

  @Column({ name: "footer_rule", type: "boolean", default: true })
  footerRule!: boolean;

  /**
   * The five lines a footer may carry, each off until the laboratory writes
   * one.
   *
   * **No default text, and no inferred claim.** An accreditation line that
   * shipped with a plausible default would have this software asserting a
   * certification on behalf of a laboratory that does not hold one — which
   * is a regulatory statement, not a placeholder. Every one of these is
   * null until somebody types it.
   */
  @Column({ name: "footer_accreditation_text", type: "varchar", length: 300, nullable: true })
  footerAccreditationText!: string | null;

  @Column({ name: "footer_certification_text", type: "varchar", length: 300, nullable: true })
  footerCertificationText!: string | null;

  @Column({ name: "footer_registration_text", type: "varchar", length: 300, nullable: true })
  footerRegistrationText!: string | null;

  @Column({ name: "footer_disclaimer_text", type: "text", nullable: true })
  footerDisclaimerText!: string | null;

  @Column({ name: "footer_thank_you_text", type: "varchar", length: 300, nullable: true })
  footerThankYouText!: string | null;

  // --- Body ----------------------------------------------------------------

  /** Overrides the document's built-in heading. Null keeps it. */
  @Column({ name: "title", type: "varchar", length: 120, nullable: true })
  title!: string | null;

  @Column({ name: "show_barcode", type: "boolean", default: true })
  showBarcode!: boolean;

  /** A faint motif behind the body, in the accent ink. Off unless asked for. */
  @Column({ name: "show_body_watermark", type: "boolean", default: false })
  showBodyWatermark!: boolean;

  @Column({ name: "show_referring_doctor", type: "boolean", default: true })
  showReferringDoctor!: boolean;

  @Column({ name: "show_patient_contact", type: "boolean", default: false })
  showPatientContact!: boolean;

  // Report
  /** The size the results print in. The head and the foot do not follow it. */
  @Column({ name: "text_size_px", type: "numeric", precision: 4, scale: 1, default: 12.7 })
  textSizePx!: string;

  @Column({ name: "show_units", type: "boolean", default: true })
  showUnits!: boolean;

  @Column({ name: "show_reference_ranges", type: "boolean", default: true })
  showReferenceRanges!: boolean;

  @Column({ name: "show_abnormal_flags", type: "boolean", default: true })
  showAbnormalFlags!: boolean;

  @Column({ name: "show_method", type: "boolean", default: true })
  showMethod!: boolean;

  @Column({ name: "show_specimen", type: "boolean", default: true })
  showSpecimen!: boolean;

  @Column({ name: "show_timeline", type: "boolean", default: true })
  showTimeline!: boolean;

  @Column({ name: "show_signatures", type: "boolean", default: true })
  showSignatures!: boolean;

  /** The band reserved above the footer for signatures. */
  @Column({ name: "signature_height_mm", type: "numeric", precision: 5, scale: 1, default: 26 })
  signatureHeightMm!: string;

  // Invoice and receipt
  @Column({ name: "show_department_totals", type: "boolean", default: true })
  showDepartmentTotals!: boolean;

  @Column({ name: "show_payment_history", type: "boolean", default: true })
  showPaymentHistory!: boolean;

  @Column({ name: "show_amount_in_words", type: "boolean", default: true })
  showAmountInWords!: boolean;

  @Column({ name: "show_balance_due", type: "boolean", default: true })
  showBalanceDue!: boolean;

  @Column({ name: "show_received_by", type: "boolean", default: true })
  showReceivedBy!: boolean;

  /** Payment terms on a bill, notes on a receipt, remarks on a report. */
  @Column({ name: "body_note", type: "text", nullable: true })
  bodyNote!: string | null;

  /** The clinical or financial disclaimer printed below the body. */
  @Column({ name: "disclaimer", type: "text", nullable: true })
  disclaimer!: string | null;

  @Column(VERSION_COLUMN)
  version!: number;
}
