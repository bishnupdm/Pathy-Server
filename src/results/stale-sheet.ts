import { createHash } from "node:crypto";

import { ConflictException } from "@nestjs/common";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import type { ParameterDataType } from "../database/entities/status.js";
import type { SaveMicroResultDto } from "./dto/micro.dto.js";
import type { SaveNarrativeResultDto } from "./dto/narrative.dto.js";

/**
 * Whether a sheet moved while somebody was typing on it
 * (docs/OFFLINE_PLAN.md §3.2).
 *
 * All three disciplines ask the same question: is what is stored now neither
 * what this person was shown nor what they are sending? The second half is
 * what lets a save whose answer was lost be sent again and succeed.
 */

/** A measured value as compared, so 1.75 and 1.7500 are one reading. */
function plain(value: string | null, dataType: ParameterDataType): string | null {
  if (value === null || dataType !== "NUMERIC") return value;
  const [whole = "", decimals = ""] = value.replace(/^-/, "").split(".");
  const digits = `${whole.replace(/^0+(?=\d)/, "")}.${decimals.replace(/0+$/, "")}`;
  return value.startsWith("-") && /[1-9]/.test(digits) ? `-${digits}` : digits;
}

export const sameValue = (
  left: string | null,
  right: string | null,
  dataType: ParameterDataType,
): boolean => plain(left, dataType) === plain(right, dataType);

const digest = (content: unknown): string =>
  createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 32);

/** The finding itself, whether it is stored or arriving. Ids are left out. */
export function cultureRevision(sheet: SaveMicroResultDto | null): string {
  return digest([
    sheet?.cultureResult ?? null,
    sheet?.colonyCount ?? null,
    sheet?.note ?? null,
    (sheet?.isolates ?? [])
      .map((isolate, index) => ({ isolate, at: isolate.displayOrder ?? index }))
      .sort((left, right) => left.at - right.at)
      .map(({ isolate }) => [
        isolate.organismId,
        isolate.colonyCount ?? null,
        isolate.note ?? null,
        (isolate.susceptibilities ?? [])
          .map((cell) => [cell.antibioticId, cell.interpretation, cell.mic ?? null].join(" "))
          .sort(),
      ]),
  ]);
}

export function narrativeRevision(sheet: SaveNarrativeResultDto | null): string {
  return digest([
    sheet?.grossDescription ?? null,
    sheet?.microscopy ?? null,
    sheet?.impression ?? null,
    sheet?.note ?? null,
  ]);
}

/** `expected` is absent from a caller that has just read the sheet. */
export function assertUnmoved(expected: string | undefined, stored: string, sent: string): void {
  if (expected === undefined || stored === expected || stored === sent) return;
  throw staleSheet("Somebody else has changed this since you opened it. Nothing was saved.");
}

export function staleSheet(message: string): ConflictException {
  return new ConflictException({ code: ApiErrorCode.CONFLICT, message });
}
