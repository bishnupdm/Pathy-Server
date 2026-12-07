import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";
import { Transform } from "class-transformer";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
const upper = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim().toUpperCase() : value;

/**
 * A yes-or-no that may arrive as a boolean or as its own spelling.
 *
 * JSON clients send `true`. An HTML form cannot: every value a `<form>`
 * produces is a string, and `CatalogueScreen` posts the whole form as
 * strings — so `"true"` has to mean what `true` means. `Boolean("false")`
 * is `true`, which is exactly the trap this avoids being written inline
 * somewhere.
 *
 * Anything else is passed through untouched so `@IsBoolean()` reports it,
 * rather than being coerced into a value nobody sent.
 */
const bool = ({ value }: { value: unknown }) => {
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
};

/**
 * Codes are normalised to upper case and restricted to a safe alphabet.
 *
 * Uniqueness is `(tenant_id, code)` in the database, which is case-sensitive.
 * Without normalisation "bio" and "BIO" would both be accepted as distinct
 * departments — a confusing outcome for something staff read and type daily.
 */
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]*$/;
const CODE_MESSAGE = "code must start with a letter or digit and contain only A-Z, 0-9, _ or -";

export class CreateCatalogueItemDto {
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

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trim)
  description?: string;

  @IsOptional()
  @IsIn(["ACTIVE", "INACTIVE"])
  status?: "ACTIVE" | "INACTIVE";
}

export class UpdateCatalogueItemDto {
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

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trim)
  description?: string;

  @IsOptional()
  @IsIn(["ACTIVE", "INACTIVE"])
  status?: "ACTIVE" | "INACTIVE";
}

export class SetStatusDto {
  @IsIn(["ACTIVE", "INACTIVE"])
  status!: "ACTIVE" | "INACTIVE";
}

export { CODE_PATTERN, CODE_MESSAGE, bool, trim, upper };

/**
 * List parameters for the master-data resources.
 *
 * Adds the retirement filter to the shared pagination parameters. It lives
 * here rather than in `PaginationQueryDto` because only configuration has a
 * record status — a patient list offering `status=INACTIVE` would be
 * advertising a filter that does nothing.
 */
export class CatalogueQueryDto extends PaginationQueryDto {
  /**
   * Retired records are hidden unless asked for. A list of configuration is
   * normally a list of what is in use.
   */
  @IsOptional()
  @IsIn(["ACTIVE", "INACTIVE", "ALL"])
  status?: "ACTIVE" | "INACTIVE" | "ALL";
}
