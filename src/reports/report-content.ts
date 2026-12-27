import type { TemplateSnapshot } from "../documents/document-chrome.js";
import type { ReportBranch, ReportDocument, ReportSignatoryBlock } from "./report-document.js";

/**
 * What one version of a report says and how it looks, as
 * `report_versions.content` holds it (docs/DATABASE.md §28).
 *
 * The whole of it: the PDF is drawn from this and nothing else, so a name, a
 * result, a range or a letterhead changed later cannot reach a report already
 * made. The one thing outside it is the pictures, which are named by file id.
 * That is why a picture a report may name is never deleted when it is replaced.
 *
 * **It is read back years later.** A field added to `ReportDocument` is missing
 * from every report made before it, so the renderer has to manage without.
 */
export interface ReportContent {
  document: StoredReportDocument;
  chrome: TemplateSnapshot;
}

/** `ReportDocument` with its pictures named rather than inlined. */
export type StoredReportDocument = Omit<ReportDocument, "branch" | "signatories"> & {
  branch: Omit<ReportBranch, "letterhead"> & { letterheadFileId: string | null };
  signatories: readonly (Omit<ReportSignatoryBlock, "signature"> & {
    signatureFileId: string | null;
  })[];
};

/**
 * Its dates as dates again: JSON gives them back as text.
 *
 * Named one by one rather than found by their shape, because a result somebody
 * typed may look like a date.
 */
export function withDates(document: StoredReportDocument): StoredReportDocument {
  const { report, order, timeline } = document;

  return {
    ...document,
    generatedAt: new Date(document.generatedAt),
    report: report && { ...report, releasedAt: date(report.releasedAt) },
    order: { ...order, placedAt: new Date(order.placedAt) },
    timeline: {
      registeredAt: new Date(timeline.registeredAt),
      collectedAt: date(timeline.collectedAt),
      receivedAt: date(timeline.receivedAt),
      reportedAt: date(timeline.reportedAt),
    },
    sections: document.sections.map((section) => ({
      ...section,
      verifiedAt: date(section.verifiedAt),
      specimen: section.specimen && {
        ...section.specimen,
        collectedAt: date(section.specimen.collectedAt),
        receivedAt: date(section.specimen.receivedAt),
      },
    })),
  };
}

function date(value: Date | null): Date | null {
  return value === null ? null : new Date(value);
}
