import { IsBooleanString, IsIn, IsOptional, IsUUID } from "class-validator";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { ORDER_PRIORITIES } from "../../database/entities/status.js";
import type { OrderPriority } from "../../database/entities/status.js";

/**
 * How far along one ordered test is, as the bench sees it.
 *
 * Derived from the results on the line rather than stored: a line's own
 * `status` says whether the specimen has arrived, and the question the
 * worklist asks is the different one of whether anybody has reported on it
 * yet. Two columns claiming to answer one question is what
 * `SAMPLE_STATUSES` refuses to do by having no `PROCESSING`, and the same
 * refusal applies here.
 *
 * `PENDING` — nothing entered. `IN_PROGRESS` — drafts saved, nothing
 * stated. `AWAITING_VERIFICATION` — stated, and waiting for somebody other
 * than the person who stated it.
 */
export const WORKLIST_STAGES = ["PENDING", "IN_PROGRESS", "AWAITING_VERIFICATION"] as const;
export type WorklistStage = (typeof WORKLIST_STAGES)[number];

/**
 * The department worklist (docs/PHASES.md Phase 11.5).
 *
 * Every filter narrows; none widens. `branchId` in particular is
 * intersected with the membership's grant rather than substituted for it,
 * exactly as the samples list and the dashboard do — asking for another
 * branch returns nothing rather than someone else's work.
 */
export class WorklistQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;

  @IsOptional() @IsUUID("4") departmentId?: string;

  @IsOptional() @IsIn([...WORKLIST_STAGES]) stage?: WorklistStage;

  @IsOptional() @IsIn([...ORDER_PRIORITIES]) priority?: OrderPriority;

  /**
   * Only lines that have missed `tests.turnaround_time`.
   *
   * A string rather than a boolean because it arrives in a query string,
   * where `IsBoolean` would reject the `"true"` a browser sends. A breach
   * is reported, never hidden, so this filter exists to let a supervisor
   * open on the breaches — not to let anyone filter them away.
   */
  @IsOptional() @IsBooleanString() breached?: string;
}
