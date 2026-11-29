import { Transform, Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

import { RECORD_STATUSES } from "../../database/entities/status.js";
import type { RecordStatus } from "../../database/entities/status.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * What a branch prints at the head and foot of a report
 * (docs/PHASES.md Phase 12.1).
 *
 * The letterhead is not here: an image arrives as multipart on its own
 * route, because a base64 blob inside a JSON body is a third the size again
 * and gives a caller no way to stream one.
 *
 * `legalName` is separate from `branches.name` on purpose. A report carries
 * the entity that is accountable for it — "Sunrise Diagnostics Private
 * Limited" — while the branch name is what staff call the place, "Bhubaneswar
 * Road". Printing the second where the first belongs is a compliance problem,
 * not a cosmetic one.
 */
export class UpdateReportIdentityDto {
  @IsOptional() @IsString() @MaxLength(200) @Transform(trimToNull) legalName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trimToNull)
  accreditationNumber?: string | null;

  /** The block under the letterhead. Plain text; line breaks are kept. */
  @IsOptional() @IsString() @MaxLength(2000) @Transform(trimToNull) address?: string | null;

  @IsOptional() @IsString() @MaxLength(30) @Transform(trimToNull) phone?: string | null;

  @IsOptional() @IsString() @MaxLength(255) @Transform(trimToNull) email?: string | null;

  /** The standing note along the foot — disclaimers, "not for medico-legal use". */
  @IsOptional() @IsString() @MaxLength(4000) @Transform(trimToNull) reportFooter?: string | null;
}

/** One authorised signatory. */
export class CreateSignatoryDto {
  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) name!: string;

  @IsOptional() @IsString() @MaxLength(200) @Transform(trimToNull) designation?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trimToNull)
  registrationNumber?: string | null;

  /**
   * The user this signatory is, where they are one.
   *
   * Optional because a consultant who signs and never logs in is ordinary.
   * Where it is set, Phase 12.2 uses it to put the verifier's attribution on
   * the document — so a branch may name one signatory per user, and the
   * database enforces that.
   */
  @IsOptional() @IsUUID("4") userId?: string | null;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) displayOrder?: number;
}

export class UpdateSignatoryDto extends CreateSignatoryDto {
  @IsOptional() @IsIn([...RECORD_STATUSES]) status?: RecordStatus;
}
