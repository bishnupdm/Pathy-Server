import type { CultureResult, ResultFlag, Susceptibility } from "../database/entities/status.js";

/**
 * The document a report renders from (docs/PHASES.md Phase 12.1).
 *
 * A **flat, already-resolved** model: every name is a string, every image
 * is a data URI, every date is formatted. Nothing here is an entity, and
 * nothing the renderer touches can lazily load a relation or reach the
 * database.
 *
 * That is the point. `ReportHtmlService` turns this into HTML and a browser
 * turns that into PDF, and neither of them should be able to ask a
 * question — a document that queried while rendering would be a document
 * whose content depends on when it was rendered. Phase 12.2 stores the
 * bytes this produces, and "a released report renders identically on every
 * later retrieval" starts with the model being settled before rendering
 * begins.
 */
export interface ReportDocument {
  branch: ReportBranch;
  patient: ReportPatient;
  order: ReportOrder;
  /**
   * The report this rendering *is*, when it is one.
   *
   * Null for a preview, which has no number and no version because nothing
   * was stored (Phase 12.1). A generated document carries both, so the
   * paper a patient holds can be matched to the row that issued it.
   */
  report: ReportIdentityBlock | null;
  /** One per ordered test, in the order the report prints them. */
  sections: readonly ReportSection[];
  /**
   * The ordered tests this document does not yet answer for, by name.
   *
   * Everything without a signed-off result, so a partial report says it is
   * one. Empty on a complete report, and then nothing is printed.
   */
  awaiting: readonly string[];
  /** The four stamps a report is read by — registered, collected, received, reported. */
  timeline: ReportTimeline;
  signatories: readonly ReportSignatoryBlock[];
  /** When this rendering was made. Printed, so a paper copy can be dated. */
  generatedAt: Date;
  /**
   * The banner across every page.
   *
   * Phase 12.1 produces nothing releasable — there is no `reports` row, no
   * number and no release — so every document it renders says so. Phase
   * 12.2 replaces this with the report's real status.
   */
  watermark: string | null;
}

/**
 * When the work happened, as the head of a report states it.
 *
 * Four stamps rather than one date, because they answer four different
 * questions a clinician asks of a result: when the patient was registered,
 * when the specimen left them, when the laboratory had it, and when the
 * finding was issued. A single "reported on" hides a tube that sat in
 * transit for a day.
 *
 * `collectedAt` is the **earliest** collection across the order's specimens
 * and `receivedAt` the **latest** arrival: together they bound the whole
 * journey, which is what somebody querying a delayed result wants. Both are
 * null until a specimen says otherwise, and an order needing no specimen at
 * all keeps them null rather than borrowing the registration time.
 *
 * `reportedAt` is when **this version of the document was produced**, which
 * is the date a laboratory reports under. A preview has none: nothing has
 * been produced, and an em dash is the honest answer while work is still
 * open.
 *
 * It is deliberately not `releasedAt`. A version owns its PDF and release
 * never re-renders it (Phase 12.2), so the release time does not exist yet
 * when the bytes are written — reading it here would print an em dash on
 * every report the laboratory ever issued. An amendment produces version
 * N+1 and stamps it with its own generation, which is what a corrected
 * report should say.
 */
export interface ReportTimeline {
  registeredAt: Date;
  collectedAt: Date | null;
  receivedAt: Date | null;
  reportedAt: Date | null;
}

export interface ReportBranch {
  /** `legal_name` where set, the branch name otherwise. */
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  accreditationNumber: string | null;
  /** The letterhead, inlined. Null when the branch has not uploaded one. */
  letterhead: string | null;
  footer: string | null;
}

export interface ReportPatient {
  name: string;
  code: string;
  gender: string;
  /** "45 y", "7 m", "—". Already computed; the renderer does no arithmetic. */
  age: string;
  /** True when the age was derived from a stated age rather than a birth date. */
  ageIsEstimated: boolean;
}

export interface ReportIdentityBlock {
  number: string;
  version: number;
  /** Null while this version has not gone to the patient. */
  releasedAt: Date | null;
}

export interface ReportOrder {
  number: string;
  placedAt: Date;
  priority: string;
  referringDoctor: string | null;
}

/** What a section says about the specimen it was run on. */
export interface ReportSpecimen {
  barcode: string | null;
  collectedAt: Date | null;
  receivedAt: Date | null;
}

interface ReportSectionBase {
  testName: string;
  testCode: string;
  method: string | null;
  departmentName: string | null;
  specimen: ReportSpecimen | null;
  /**
   * True when nothing has been stated against this line yet.
   *
   * A pending section prints the test's parameters, their units and the
   * ranges that will interpret them, with no values — the form the result
   * will fill in. It exists for one reader: somebody looking at an order
   * before the bench has finished, who needs to see what is coming as well
   * as what has arrived.
   *
   * **Only a preview carries one.** A generated report prints verified
   * findings and nothing else (Phase 12.2), so a released document can
   * never list a test it is silent about — which is the hazard the old
   * unconditional skip was avoiding, kept here by narrowing rather than by
   * omission. The renderer marks every pending section as such, so an empty
   * row can never be read as a finding of "nothing".
   */
  pending: boolean;
  /** Shown beside the heading while anything in the section is unverified. */
  verified: boolean;
  /**
   * Who signed this section off, and when
   * (docs/PHASES.md Phase 12.2 — "the verifier's attribution on the
   * document").
   *
   * Per section rather than per report, because two tests on one order are
   * routinely verified by different people — a biochemist and a
   * histopathologist — and a single name at the foot would attribute both
   * to one of them.
   */
  verifiedBy: ReportAttribution | null;
  verifiedAt: Date | null;
}

/**
 * How a verifier is named on a document.
 *
 * Resolved from `report_signatories` by the user who verified, so what
 * prints is the professional name, designation and registration the
 * laboratory configured — not an account's display name. Falls back to the
 * user's own name where no signatory row links to them, because an
 * unattributed verified result is worse than an imperfectly attributed one.
 */
export interface ReportAttribution {
  name: string;
  designation: string | null;
  registrationNumber: string | null;
}

/**
 * The three layouts §12.1 names.
 *
 * A discriminated union rather than an optional-everything shape, so the
 * renderer cannot print a susceptibility grid with no isolates or a
 * narrative with a reference range column.
 */
export type ReportSection =
  | (ReportSectionBase & { kind: "QUANTITATIVE"; rows: readonly QuantitativeRow[] })
  | (ReportSectionBase & { kind: "MICROBIOLOGY"; culture: CultureBlock })
  | (ReportSectionBase & { kind: "NARRATIVE"; narrative: NarrativeBlock });

export interface QuantitativeRow {
  parameter: string;
  /** The measured value as text. Never a number — see docs/DATABASE.md §2. */
  value: string;
  unit: string | null;
  /** `6 – 8.3`, `< 5`, or null where no range applied to this patient. */
  referenceRange: string | null;
  flag: ResultFlag | null;
}

export interface CultureBlock {
  result: CultureResult | null;
  colonyCount: string | null;
  note: string | null;
  isolates: readonly IsolateBlock[];
}

export interface IsolateBlock {
  organism: string;
  colonyCount: string | null;
  note: string | null;
  susceptibilities: readonly {
    antibiotic: string;
    interpretation: Susceptibility;
    mic: string | null;
  }[];
}

export interface NarrativeBlock {
  grossDescription: string | null;
  microscopy: string | null;
  impression: string | null;
  note: string | null;
}

export interface ReportSignatoryBlock {
  name: string;
  designation: string | null;
  registrationNumber: string | null;
  /** The signature image, inlined. Null where none was uploaded. */
  signature: string | null;
}
