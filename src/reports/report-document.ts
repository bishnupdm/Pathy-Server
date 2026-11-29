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
