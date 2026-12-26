import type { ResultStatus } from "../database/entities/status.js";
import type { NarrativeTemplate } from "../master-data/entities/narrative-template.entity.js";
import type { OrderItem } from "../orders/entities/order-item.entity.js";
import type { Sample } from "../samples/entities/sample.entity.js";
import type { NarrativeResultVersion } from "./entities/narrative-result-version.entity.js";
import type { NarrativeResult } from "./entities/narrative-result.entity.js";
import type { SheetContext } from "./result-lifecycle.service.js";
import { narrativeRevision } from "./stale-sheet.js";

/** A narrative report on the wire (docs/DATABASE.md §25.2, docs/API.md §17.2). */
export interface NarrativeResultView {
  id: string;
  orderItemId: string;
  sampleId: string | null;
  branchId: string;
  grossDescription: string | null;
  microscopy: string | null;
  impression: string | null;
  note: string | null;
  status: ResultStatus;
  enteredBy: string | null;
  verifiedBy: string | null;
  verifiedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface NarrativeResultVersionView {
  id: string;
  versionNumber: number;
  grossDescription: string | null;
  microscopy: string | null;
  impression: string | null;
  note: string | null;
  status: ResultStatus;
  reason: string | null;
  createdBy: string | null;
  createdAt: Date;
}

/**
 * Everything the narrative screen needs, in one response.
 *
 * The templates travel with it because applying one is the first thing a
 * pathologist does, and they are filtered to the specimen in hand —
 * §16.1 keys them on the sample type because that is how somebody reaches
 * for one.
 */
export interface NarrativeSheet {
  orderItem: OrderItem;
  sample: Sample | null;
  drawnAt: Date;
  enterable: boolean;
  blockedReason: string | null;
  /** Whether submitting hands the sheet on, or finishes it — see `EntrySheet`. */
  requiresVerification: boolean;
  result: NarrativeResultView | null;
  /** What the finding says now, for `expectedRevision` on the next save. */
  revision: string;
  templates: NarrativeTemplate[];
  versions: NarrativeResultVersionView[];
}

export function narrativeSheetView(input: {
  entry: SheetContext;
  result: NarrativeResult | null;
  templates: NarrativeTemplate[];
  versions: NarrativeResultVersion[];
  enterable: boolean;
  blockedReason: string | null;
  requiresVerification: boolean;
}): NarrativeSheet {
  return {
    orderItem: input.entry.orderItem,
    sample: input.entry.sample,
    drawnAt: input.entry.drawnAt,
    enterable: input.enterable,
    blockedReason: input.blockedReason,
    requiresVerification: input.requiresVerification,
    result: input.result === null ? null : narrativeResultView(input.result),
    revision: narrativeRevision(input.result),
    templates: input.templates,
    versions: input.versions.map(narrativeVersionView),
  };
}

export function narrativeResultView(result: NarrativeResult): NarrativeResultView {
  return {
    id: result.id,
    orderItemId: result.orderItemId,
    sampleId: result.sampleId,
    branchId: result.branchId,
    grossDescription: result.grossDescription,
    microscopy: result.microscopy,
    impression: result.impression,
    note: result.note,
    status: result.status,
    enteredBy: result.enteredBy,
    verifiedBy: result.verifiedBy,
    verifiedAt: result.verifiedAt,
    version: result.version,
    createdAt: result.createdAt,
    updatedAt: result.updatedAt,
  };
}

export function narrativeVersionView(version: NarrativeResultVersion): NarrativeResultVersionView {
  return {
    id: version.id,
    versionNumber: version.versionNumber,
    grossDescription: version.grossDescription,
    microscopy: version.microscopy,
    impression: version.impression,
    note: version.note,
    status: version.status,
    reason: version.reason,
    createdBy: version.createdBy,
    createdAt: version.createdAt,
  };
}
