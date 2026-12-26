import type { CultureResult, ResultStatus, Susceptibility } from "../database/entities/status.js";
import type { Antibiotic } from "../master-data/entities/antibiotic.entity.js";
import type { Organism } from "../master-data/entities/organism.entity.js";
import type { OrderItem } from "../orders/entities/order-item.entity.js";
import type { Sample } from "../samples/entities/sample.entity.js";
import type {
  IsolateSnapshot,
  MicroResultVersion,
} from "./entities/micro-result-version.entity.js";
import type { MicroResult } from "./entities/micro-result.entity.js";
import type { SheetContext } from "./result-lifecycle.service.js";
import { cultureRevision } from "./stale-sheet.js";

/** One cell of the grid on the wire. */
export interface SusceptibilityView {
  id: string;
  antibioticId: string;
  antibioticName: string;
  antibioticCode: string;
  interpretation: Susceptibility;
  mic: string | null;
}

/** One isolate, with the panel it was tested against. */
export interface IsolateView {
  id: string;
  organismId: string;
  organismName: string;
  organismCode: string;
  gramStain: string | null;
  colonyCount: string | null;
  note: string | null;
  displayOrder: number;
  susceptibilities: SusceptibilityView[];
}

/** A culture on the wire (docs/DATABASE.md §25.1, docs/API.md §17.1). */
export interface MicroResultView {
  id: string;
  orderItemId: string;
  sampleId: string | null;
  branchId: string;
  cultureResult: CultureResult | null;
  colonyCount: string | null;
  note: string | null;
  status: ResultStatus;
  isolates: IsolateView[];
  enteredBy: string | null;
  verifiedBy: string | null;
  verifiedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

/** One stated version of a culture, grid and all. */
export interface MicroResultVersionView {
  id: string;
  versionNumber: number;
  cultureResult: CultureResult | null;
  colonyCount: string | null;
  note: string | null;
  isolates: IsolateSnapshot[];
  status: ResultStatus;
  reason: string | null;
  createdBy: string | null;
  createdAt: Date;
}

/**
 * Everything the microbiology screen needs, in one response.
 *
 * The masters travel with it because the screen *is* a grid of pickers: an
 * organism list to add a row from and an antibiotic list to build the
 * columns. Fetching them separately would be three requests to draw one
 * sheet, and the two that matter would arrive after the one that does not.
 */
export interface MicroSheet {
  orderItem: OrderItem;
  sample: Sample | null;
  drawnAt: Date;
  enterable: boolean;
  /** Why not, in words a technician can act on. Null when enterable. */
  blockedReason: string | null;
  /** Whether submitting hands the sheet on, or finishes it — see `EntrySheet`. */
  requiresVerification: boolean;
  result: MicroResultView | null;
  /** What the finding says now, for `expectedRevision` on the next save. */
  revision: string;
  organisms: Organism[];
  antibiotics: Antibiotic[];
  versions: MicroResultVersionView[];
}

export function microSheetView(input: {
  entry: SheetContext;
  result: MicroResult | null;
  organisms: Organism[];
  antibiotics: Antibiotic[];
  versions: MicroResultVersion[];
  enterable: boolean;
  blockedReason: string | null;
  requiresVerification: boolean;
}): MicroSheet {
  return {
    orderItem: input.entry.orderItem,
    sample: input.entry.sample,
    drawnAt: input.entry.drawnAt,
    enterable: input.enterable,
    blockedReason: input.blockedReason,
    requiresVerification: input.requiresVerification,
    result: input.result === null ? null : microResultView(input.result),
    revision: cultureRevision(input.result),
    organisms: input.organisms,
    antibiotics: input.antibiotics,
    versions: input.versions.map(microVersionView),
  };
}

export function microResultView(result: MicroResult): MicroResultView {
  return {
    id: result.id,
    orderItemId: result.orderItemId,
    sampleId: result.sampleId,
    branchId: result.branchId,
    cultureResult: result.cultureResult,
    colonyCount: result.colonyCount,
    note: result.note,
    status: result.status,
    isolates: [...(result.isolates ?? [])]
      .sort(
        (left, right) =>
          left.displayOrder - right.displayOrder ||
          (left.organism?.name ?? "").localeCompare(right.organism?.name ?? ""),
      )
      .map((isolate) => ({
        id: isolate.id,
        organismId: isolate.organismId,
        organismName: isolate.organism?.name ?? "",
        organismCode: isolate.organism?.code ?? "",
        gramStain: isolate.organism?.gramStain ?? null,
        colonyCount: isolate.colonyCount,
        note: isolate.note,
        displayOrder: isolate.displayOrder,
        susceptibilities: [...(isolate.susceptibilities ?? [])]
          .sort(
            (left, right) =>
              (left.antibiotic?.displayOrder ?? 0) - (right.antibiotic?.displayOrder ?? 0) ||
              (left.antibiotic?.name ?? "").localeCompare(right.antibiotic?.name ?? ""),
          )
          .map((cell) => ({
            id: cell.id,
            antibioticId: cell.antibioticId,
            antibioticName: cell.antibiotic?.name ?? "",
            antibioticCode: cell.antibiotic?.code ?? "",
            interpretation: cell.interpretation,
            mic: cell.mic,
          })),
      })),
    enteredBy: result.enteredBy,
    verifiedBy: result.verifiedBy,
    verifiedAt: result.verifiedAt,
    version: result.version,
    createdAt: result.createdAt,
    updatedAt: result.updatedAt,
  };
}

export function microVersionView(version: MicroResultVersion): MicroResultVersionView {
  return {
    id: version.id,
    versionNumber: version.versionNumber,
    cultureResult: version.cultureResult,
    colonyCount: version.colonyCount,
    note: version.note,
    isolates: version.isolates,
    status: version.status,
    reason: version.reason,
    createdBy: version.createdBy,
    createdAt: version.createdAt,
  };
}
