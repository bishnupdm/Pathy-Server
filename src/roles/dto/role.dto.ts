import { ArrayUnique, IsArray, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { Transform } from "class-transformer";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export class CreateRoleDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @Transform(trim)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trim)
  description?: string;

  /**
   * What the role grants, optional at creation.
   *
   * A role confers nothing on anybody as of 2026-12-25 — access is granted
   * per member (`docs/API.md` §11.1) — but a role is still a named set of
   * permissions, and creating one with its set in the same request is what
   * the editor does. Codes are validated against the catalogue in the
   * service.
   */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  permissions?: string[];
}

/**
 * Renaming a role, or re-describing it.
 *
 * Both optional and only what the body names is written — the same rule
 * every other update DTO in this system follows.
 */
export class UpdateRoleDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @Transform(trim)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trim)
  description?: string;
}

/**
 * A role's permissions, replaced as a whole set.
 *
 * Never a delta: two administrators editing one role concurrently end with
 * one of their intended sets rather than a merge of both. The codes
 * themselves are validated against the catalogue in the service, which is
 * the closed set that can answer "is this a code".
 */
export class SetRolePermissionsDto {
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  permissions!: string[];
}
