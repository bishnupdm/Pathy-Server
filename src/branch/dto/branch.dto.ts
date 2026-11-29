import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";
import { Transform } from "class-transformer";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { RECORD_STATUSES } from "../../database/entities/status.js";
import type { RecordStatus } from "../../database/entities/status.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
const upper = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim().toUpperCase() : value;

/**
 * Branch codes follow the same rule as every other tenant-scoped code.
 *
 * Uniqueness is `(tenant_id, code)` and PostgreSQL compares case-sensitively,
 * so without normalisation "main" and "MAIN" would be two branches — and
 * both would appear in a branch picker with nothing to tell them apart.
 */
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]*$/;
const CODE_MESSAGE = "code must start with a letter or digit and contain only A-Z, 0-9, _ or -";

/**
 * The fields a branch administrator owns.
 *
 * Deliberately **not** `legalName`, `accreditationNumber`, `reportFooter` or
 * `letterheadFileId`: those four are what a branch prints on a report, they
 * are edited through `PUT /branches/:id/report-identity`, and the letterhead
 * is a file reference that only `FilesService` may set. Accepting them here
 * would be a second way to change a report's identity, one of which does no
 * file validation (docs/PHASES.md Phase 12.1).
 */
class BranchFieldsDto {
  @IsOptional() @IsString() @MaxLength(2000) @Transform(trim) address?: string;
  @IsOptional() @IsString() @MaxLength(30) @Transform(trim) phone?: string;
  @IsOptional() @IsEmail() @MaxLength(255) @Transform(trim) email?: string;
  @IsOptional() @IsIn(RECORD_STATUSES) status?: RecordStatus;
}

export class CreateBranchDto extends BranchFieldsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @Transform(trim)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code!: string;
}

export class UpdateBranchDto extends BranchFieldsDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @Transform(trim)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @Matches(CODE_PATTERN, { message: CODE_MESSAGE })
  @Transform(upper)
  code?: string;
}

export class SetBranchStatusDto {
  @IsIn(RECORD_STATUSES)
  status!: RecordStatus;
}

export class BranchQueryDto extends PaginationQueryDto {
  /** Retired branches are hidden unless asked for. */
  @IsOptional()
  @IsIn([...RECORD_STATUSES, "ALL"])
  status?: RecordStatus | "ALL";
}
