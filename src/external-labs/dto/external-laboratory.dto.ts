import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import { Transform } from "class-transformer";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { EXTERNAL_REPORT_METHODS, RECORD_STATUSES } from "../../database/entities/status.js";
import type { ExternalReportMethod, RecordStatus } from "../../database/entities/status.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/** Ten years of minutes. Past this a turnaround is a typing mistake. */
const MAX_TURNAROUND_MINUTES = 5_256_000;

/**
 * The optional half of an external laboratory, shared by create and update.
 *
 * Every field is `clearable` in the sense the master-data drawer means:
 * sending `""` stores null, so a contact that has changed can be removed
 * rather than only overwritten. Omitting a field leaves what is stored
 * alone — an absent optional must never overwrite a value
 * (`CatalogueService.update` makes the same distinction).
 */
class ExternalLaboratoryFieldsDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Transform(trimToNull)
  contactPerson?: string | null;

  @IsOptional() @IsString() @MaxLength(30) @Transform(trimToNull) phone?: string | null;

  /**
   * Not `@IsEmail`.
   *
   * The address here is a laboratory's published contact, and this system
   * never sends to it — nothing in this module emails an external
   * laboratory, because the brief keeps integration manual-first. Refusing a
   * shared mailbox written as `labs@acme` or `a@b` because a validator
   * dislikes it would block configuration for no gain. The one place an
   * address *is* validated strictly is `patient_delivery_consents`, where
   * something is actually sent.
   */
  @IsOptional() @IsString() @MaxLength(255) @Transform(trimToNull) email?: string | null;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trimToNull) address?: string | null;
  @IsOptional() @IsString() @MaxLength(120) @Transform(trimToNull) city?: string | null;
  @IsOptional() @IsString() @MaxLength(120) @Transform(trimToNull) state?: string | null;
  @IsOptional() @IsString() @MaxLength(20) @Transform(trimToNull) postalCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trimToNull)
  registrationNumber?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(trimToNull)
  accreditation?: string | null;

  /** A calendar date — see the column's note on why it is not an instant. */
  @IsOptional() @IsDateString({ strict: true }) accreditationValidUntil?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  @Transform(trimToNull)
  escalationContact?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Transform(trimToNull)
  escalationPhone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Transform(trimToNull)
  escalationEmail?: string | null;

  /** Minutes, like `tests.turnaround_time`. A mapping may override it. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_TURNAROUND_MINUTES)
  defaultTurnaroundMinutes?: number | null;

  @IsOptional() @IsIn([...EXTERNAL_REPORT_METHODS]) reportMethod?: ExternalReportMethod | null;

  @IsOptional() @IsString() @MaxLength(4000) @Transform(trimToNull) notes?: string | null;
}

/**
 * ## `allBranches` is deliberately absent from both of these
 *
 * It is **derived**, not stated: `PUT /:id/branches` with a non-empty list
 * restricts the laboratory, and with an empty list opens it to every branch.
 * One way to change it and one meaning.
 *
 * Accepting it here as well would be two ways, and they would disagree —
 * `PATCH { allBranches: true }` would open a laboratory while leaving the
 * branch rows behind, so the stored restriction and the flag that decides
 * whether anything reads it would say different things. "Which branches" is
 * one answer, replaced wholesale, for the same reason Phase 5.1 gave for
 * member branch grants.
 *
 * `forbidNonWhitelisted` is on, so a request that sends it is refused rather
 * than silently ignored.
 */
export class CreateExternalLaboratoryDto extends ExternalLaboratoryFieldsDto {
  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name!: string;

  @IsString() @MinLength(1) @MaxLength(50) @Transform(trim) code!: string;
}

export class UpdateExternalLaboratoryDto extends ExternalLaboratoryFieldsDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name?: string;

  @IsOptional() @IsString() @MinLength(1) @MaxLength(50) @Transform(trim) code?: string;
}

export class SetExternalLaboratoryStatusDto {
  @IsIn([...RECORD_STATUSES]) status!: RecordStatus;
}

/**
 * Which branches may refer to this laboratory — replaced wholesale.
 *
 * A non-empty list restricts the laboratory to those branches; an empty list
 * opens it to every branch. This is the **only** way `all_branches` changes,
 * which is what keeps the flag and the rows it governs from disagreeing.
 *
 * "Available at no branch" is therefore not expressible, and deliberately:
 * it is configuration nobody can use and reads as "not configured yet" to
 * the next person. Retirement is how an arrangement is taken out of use, and
 * it says so.
 */
export class SetExternalLaboratoryBranchesDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID("4", { each: true }) branchIds!: string[];
}

export class ExternalLaboratoryQueryDto extends PaginationQueryDto {
  /** Retired laboratories are hidden unless asked for. */
  @IsOptional() @IsIn([...RECORD_STATUSES, "ALL"]) status?: RecordStatus | "ALL";

  /**
   * Narrow to laboratories available at one branch.
   *
   * Intersected with the caller's own branch grant, never substituted for
   * it — asking for a branch outside the grant narrows the result to
   * nothing (docs/MULTI_TENANCY.md §11).
   */
  @IsOptional() @IsUUID("4") branchId?: string;

  /** Laboratories that map this internal test. For the referral drawer. */
  @IsOptional() @IsUUID("4") testId?: string;
}
