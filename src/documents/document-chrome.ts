import type { ContactGlyph } from "./curve-theme.js";
import type {
  Alignment,
  ChromeMode,
  DocumentFont,
  DocumentTheme,
  DocumentType,
  HeaderLayout,
  ImageFit,
  PageSize,
} from "./document-types.js";

/**
 * The furniture around a document, resolved
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD.4).
 *
 * The same shape rule as `ReportDocument` and `BillDocument`, for the same
 * reason: **flat and already settled**. Every image is a data URI, every
 * measurement is a number of millimetres, every piece of text is the string
 * that will be printed. A renderer holding one of these cannot query, cannot
 * fall back and cannot decide which of a branch's or a tenant's values wins
 * — all of that happened before it was handed over.
 *
 * ## Millimetres are numbers here, and that is not the money rule
 *
 * `document_templates` stores heights as `NUMERIC` and TypeORM hands them
 * over as strings, like every other numeric in this schema. These become
 * `number` at this boundary, deliberately. The rule that nothing parses a
 * NUMERIC to add it up is about **money**, where a rounding error is a
 * financial defect; page geometry is arithmetic a stylesheet is going to do
 * in floating point regardless, and 30.5mm is not an amount anybody
 * reconciles.
 */
export interface DocumentChrome {
  documentType: DocumentType;
  /** The template this came from, for anything that wants to say so. */
  templateId: string;
  /** How a `BUILT` band is composed. */
  theme: DocumentTheme;
  page: ChromePage;
  palette: ChromePalette;
  /** A CSS font stack, already chosen from the closed list. */
  fontStack: string;
  /**
   * A whole-page letterhead, inlined. Null unless the header mode is
   * `FULL_PAGE`.
   *
   * It is a property of the **page**, not of a band: it is painted behind
   * the entire sheet and repeats on every one, and when it is present no
   * band is drawn at all. The band heights still reserve their space, so
   * body text cannot run over the artwork's own head and foot.
   */
  pageImage: string | null;
  /** Null when the document has no head — pre-printed stationery. */
  header: ChromeHeader | null;
  footer: ChromeFooter | null;
  body: ChromeBody;
  /** Overrides the document's built-in heading; null keeps it. */
  title: string | null;
}

export interface ChromePage {
  size: PageSize;
  /** The author's margins. The header and footer bands are added to these. */
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
}

/**
 * The three inks a document uses.
 *
 * Never null here — `BrandingService` substitutes the document's built-in
 * values, so a renderer always has a colour and never has to carry a
 * fallback of its own. Two renderers with two fallbacks is two documents.
 */
export interface ChromePalette {
  primary: string;
  secondary: string;
  text: string;
  /** The brand accent — the curve, the icon discs, the badge rules. */
  accent: string;
}

interface ChromeBandBase {
  mode: ChromeMode;
  /** How a `BUILT` band is composed. Meaningless for `UPLOAD`. */
  theme: DocumentTheme;
  heightMm: number;
  align: Alignment;
  /** Painted on every page rather than only the first. */
  repeat: boolean;
  rule: boolean;
}

export interface ChromeHeader extends ChromeBandBase {
  /** The uploaded artwork, inlined. Null in `BUILT` and `NONE` modes. */
  image: string | null;
  fit: ImageFit;
  layout: HeaderLayout;
  /** The typeset identity, for `BUILT` mode. */
  logo: string | null;
  secondaryLogo: string | null;
  name: string;
  tagline: string | null;
  /** Phone, email, address and website, already filtered and ordered. */
  contact: readonly string[];
  /**
   * What each `contact` entry is, so a row keeps its own icon when one
   * before it is missing. Absent from versions stored before it existed,
   * which go on printing as they were issued.
   */
  contactKinds?: readonly ContactGlyph[];
  address: string | null;
  registrationNumber: string | null;
}

export interface ChromeFooter extends ChromeBandBase {
  image: string | null;
  fit: ImageFit;
  contact: readonly string[];
  showPageNumbers: boolean;
  /**
   * Page numbers print over a full-page letterhead too. Absent from versions
   * stored before they could, which go on printing without them.
   */
  numbersOnLetterhead?: boolean;
  /**
   * The five configured lines, in print order, already filtered to the ones
   * the laboratory actually wrote. **Nothing is inferred**: an empty list
   * means a footer with no claims on it, which is the correct output for a
   * laboratory that has made none.
   */
  lines: readonly string[];
  /** Printed smaller and last. Null unless configured. */
  disclaimer: string | null;
}

/**
 * What the body shows.
 *
 * One shape for all three documents. Each renderer reads the handful that
 * mean something to it and ignores the rest — see the note on
 * `DocumentTemplate` for why that is better than three overlapping shapes.
 */
export interface ChromeBody {
  showBarcode: boolean;
  /** A faint motif behind the body, in the accent ink. */
  showWatermark: boolean;
  showReferringDoctor: boolean;
  showPatientContact: boolean;
  /** The report's alone. Absent from a bill, and from versions stored before it. */
  textSizePx?: number;
  showUnits: boolean;
  showReferenceRanges: boolean;
  showAbnormalFlags: boolean;
  showMethod: boolean;
  showSpecimen: boolean;
  showTimeline: boolean;
  showSignatures: boolean;
  signatureHeightMm: number;
  showDepartmentTotals: boolean;
  showPaymentHistory: boolean;
  showAmountInWords: boolean;
  showBalanceDue: boolean;
  showReceivedBy: boolean;
  note: string | null;
  disclaimer: string | null;
}

// ---------------------------------------------------------------- snapshot

/**
 * The frozen form of the above, as `document_template_versions.snapshot`
 * holds it.
 *
 * Identical to `DocumentChrome` except that **images are file ids rather
 * than data URIs**. Inlining the bytes would make this the largest table in
 * the schema for no gain: a template image is never deleted when it is
 * replaced, so the id resolves for as long as the version does.
 *
 * Every field is optional-free and fully populated at write time. A
 * snapshot read back years later must not need a default, because the
 * default it would need is this year's.
 */
export interface TemplateSnapshot {
  documentType: DocumentType;
  templateId: string;
  templateName: string;
  page: ChromePage;
  palette: ChromePalette;
  font: DocumentFont;
  theme: DocumentTheme;
  /** The whole-page letterhead's file id, for `FULL_PAGE`. */
  pageImageFileId: string | null;
  header: SnapshotHeader | null;
  footer: SnapshotFooter | null;
  body: ChromeBody;
  title: string | null;
}

export type SnapshotHeader = Omit<ChromeHeader, "image" | "logo" | "secondaryLogo"> & {
  imageFileId: string | null;
  logoFileId: string | null;
  secondaryLogoFileId: string | null;
};

export type SnapshotFooter = Omit<ChromeFooter, "image"> & {
  imageFileId: string | null;
};
