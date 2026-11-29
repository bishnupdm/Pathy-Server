import type { ResultFlag, ResultStatus } from "../database/entities/status.js";
import type { ReferenceRange } from "../master-data/entities/reference-range.entity.js";
import type { TestParameter } from "../master-data/entities/test-parameter.entity.js";
import type { CriticalValueAcknowledgement } from "./entities/critical-value-acknowledgement.entity.js";
import type { ResultVersion } from "./entities/result-version.entity.js";
import type { Result } from "./entities/result.entity.js";

/**
 * A result on the wire (docs/DATABASE.md §25, docs/API.md §17).
 *
 * §25 names one `value`, and the API keeps that promise even though the
 * table holds two columns: numeric values live in `value_numeric` as
 * NUMERIC so that PostgreSQL can flag, compare and calculate over them,
 * and everything else in `value_text`. Which column a value came from is
 * storage, and the parameter's `dataType` already tells a client what it is
 * looking at — so one field crosses the boundary, as a **string**, exactly
 * as every NUMERIC in this system does.
 */
export interface ResultView {
  id: string;
  orderItemId: string;
  testParameterId: string;
  sampleId: string | null;
  branchId: string;
  value: string | null;
  unit: string | null;
  flag: ResultFlag | null;
  status: ResultStatus;
  referenceRangeId: string | null;
  previousResultId: string | null;
  /** How far this value moved from the patient's previous one, per cent. */
  deltaPercent: string | null;
  enteredBy: string | null;
  verifiedBy: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  referenceRange?: ReferenceRange | null;
  testParameter?: TestParameter | null;
  previousResult?: ResultView | null;
}

/** One stated version of a result (§26). Same single-`value` contract. */
export interface ResultVersionView {
  id: string;
  resultId: string;
  versionNumber: number;
  value: string | null;
  unit: string | null;
  flag: ResultFlag | null;
  status: ResultStatus;
  reason: string | null;
  createdBy: string | null;
  createdAt: Date;
}

/** What `results/:id` answers with. */
export interface ResultDetailView {
  result: ResultView;
  versions: ResultVersionView[];
  acknowledgements: CriticalValueAcknowledgement[];
}

export function resultView(result: Result): ResultView {
  return {
    id: result.id,
    orderItemId: result.orderItemId,
    testParameterId: result.testParameterId,
    sampleId: result.sampleId,
    branchId: result.branchId,
    value: result.valueNumeric ?? result.valueText,
    unit: result.unit,
    flag: result.flag,
    status: result.status,
    referenceRangeId: result.referenceRangeId,
    previousResultId: result.previousResultId,
    deltaPercent: result.deltaPercent,
    enteredBy: result.enteredBy,
    verifiedBy: result.verifiedBy,
    version: result.version,
    createdAt: result.createdAt,
    updatedAt: result.updatedAt,
    // Relations only when they were loaded: an absent key says "not asked
    // for", where null would claim there is none.
    ...(result.referenceRange !== undefined ? { referenceRange: result.referenceRange } : {}),
    ...(result.testParameter !== undefined ? { testParameter: result.testParameter } : {}),
    ...(result.previousResult !== undefined
      ? { previousResult: result.previousResult ? resultView(result.previousResult) : null }
      : {}),
  };
}

export function resultVersionView(version: ResultVersion): ResultVersionView {
  return {
    id: version.id,
    resultId: version.resultId,
    versionNumber: version.versionNumber,
    value: version.valueNumeric ?? version.valueText,
    unit: version.unit,
    flag: version.flag,
    status: version.status,
    reason: version.reason,
    createdBy: version.createdBy,
    createdAt: version.createdAt,
  };
}
