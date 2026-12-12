import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from "class-validator";
import { Transform } from "class-transformer";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { REFERRAL_COST_STATUSES, REFERRAL_STATUSES } from "../../database/entities/status.js";
import type { ReferralCostStatus, ReferralStatus } from "../../database/entities/status.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * Refer one ordered test to an external laboratory.
 *
 * ## What the caller does not send
 *
 * The branch, the order, the patient and the visit all come from the order
 * line named in the route — the same rule orders take from visits and
 * invoices from orders. The specimen is resolved through `sample_items`
 * rather than supplied, because the only specimen a referral may name is one
 * that actually carried this test, and the caller is in no position to
 * assert that. The external test's name, code, cost and turnaround are
 * copied from the mapping, so a client cannot quote itself a different rate.
 *
 * So the whole request is: which laboratory, and optionally why.
 */
export class CreateReferralDto {
  /**
   * The referral's own id, where the client minted one.
   *
   * Makes the request idempotent: posting the same referral twice returns
   * the first one rather than raising a second. Written through
   * `TenantScopedRepository.insert`, never `save` — given a primary key
   * `save` finds and updates whatever row holds it, unscoped by tenant.
   */
  @IsOptional() @IsUUID("4") id?: string;

  /** Which laboratory. Chosen by a person; nothing routes automatically. */
  @IsUUID("4") externalLaboratoryId!: string;

  /**
   * Commit it straight to `AWAITING_DISPATCH` rather than leaving a draft.
   *
   * The common case: somebody looking at a received tube decides it is
   * going out. A draft exists for the other case — a referral begun before
   * the specimen has arrived, which cannot be committed yet because a
   * laboratory may not send what it does not hold.
   */
  @IsOptional() @IsIn(["DRAFT", "AWAITING_DISPATCH"]) status?: "DRAFT" | "AWAITING_DISPATCH";

  @IsOptional() @IsString() @MaxLength(4000) @Transform(trimToNull) notes?: string | null;
}

/**
 * Change what a referral says about itself — never where it is.
 *
 * Status is moved by the named lifecycle routes, each of which records an
 * event and checks its own transition. A `PATCH` that could also set the
 * status would be a second way to move one, and the two would not agree
 * about what has to be true first.
 */
export class UpdateReferralDto {
  /** Their number for this referral, once they have given us one. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trimToNull)
  externalReferenceNumber?: string | null;

  @IsOptional() @IsString() @MaxLength(4000) @Transform(trimToNull) notes?: string | null;

  /**
   * A revised expected date, where the laboratory has given one.
   *
   * Settable because the stored date is computed from a promised turnaround
   * and a promise can be revised — which is exactly the case the overdue
   * queue needs to reflect. Clearing it is not offered: a referral that had
   * a due date and now has none would silently leave the overdue queue.
   */
  @IsOptional() @IsDateString({ strict: true }) expectedResultAt?: string;
}

/** Why a referral is being withdrawn, or why the external laboratory refused it. */
export class ReferralReasonDto {
  @IsString() @MinLength(1) @MaxLength(500) @Transform(trim) reason!: string;
}

/**
 * A note against a referral that moves nothing.
 *
 * `FOLLOW_UP` is somebody having telephoned; `DELAY_NOTED` is the external
 * laboratory saying why it is late. Both are appended to
 * `external_referral_events` and neither touches the status — which is the
 * whole reason that table exists rather than a notes column that each entry
 * would overwrite.
 */
export class ReferralFollowUpDto {
  @IsOptional() @IsUUID("4") id?: string;

  @IsIn(["FOLLOW_UP", "DELAY_NOTED"]) eventType!: "FOLLOW_UP" | "DELAY_NOTED";

  @IsString() @MinLength(1) @MaxLength(2000) @Transform(trim) notes!: string;

  /** When it happened, which is not when the server heard about it. */
  @IsOptional() @IsDateString({ strict: true }) eventTime?: string;
}

/** The external laboratory has confirmed the specimen arrived. */
export class AcknowledgeReferralDto {
  @IsOptional() @IsUUID("4") id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trimToNull)
  externalReferenceNumber?: string | null;

  @IsOptional() @IsDateString({ strict: true }) eventTime?: string;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trimToNull) notes?: string | null;
}

export class ReferralQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;
  @IsOptional() @IsUUID("4") externalLaboratoryId?: string;
  @IsOptional() @IsUUID("4") patientId?: string;
  @IsOptional() @IsUUID("4") orderId?: string;
  @IsOptional() @IsUUID("4") testId?: string;

  /**
   * `OUTSTANDING` spans the five statuses that are still somebody's job, as
   * `SampleQueryDto.status` does for specimens: a screen's question that
   * covers several values has to be answered in SQL, or the page is filtered
   * after pagination and the row count becomes a lie.
   */
  @IsOptional()
  @IsIn([...REFERRAL_STATUSES, "ALL", "OUTSTANDING"])
  status?: ReferralStatus | "ALL" | "OUTSTANDING";

  @IsOptional() @IsIn([...REFERRAL_COST_STATUSES]) costStatus?: ReferralCostStatus;

  /**
   * Past its expected date and still outstanding.
   *
   * A string rather than a boolean because it arrives in a query string,
   * where `?overdue=false` would otherwise be the truthy string `"false"` —
   * the same shape `WorklistQueryDto.breached` uses.
   */
  @IsOptional() @IsIn(["true", "false"]) overdue?: "true" | "false";

  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
}
