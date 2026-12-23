import { Transform } from "class-transformer";
import { IsIn, IsOptional, IsString, Matches, MaxLength } from "class-validator";

import { DOCUMENT_FONTS } from "../document-types.js";
import type { DocumentFont } from "../document-types.js";

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * A colour arrives in whatever case the picker produced it.
 *
 * Lower-cased here rather than in the service, so the CHECK constraint —
 * which is case-sensitive, deliberately, because one spelling in the column
 * is one spelling to compare — never sees `#FFFFFF`.
 */
const toHexColor = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim().toLowerCase();
  return trimmed === "" ? null : trimmed;
};

/**
 * The laboratory's shared branding (docs/API.md §22.1).
 *
 * The logos are not here: an image arrives as multipart on its own route,
 * for the reason `UpdateReportIdentityDto` gives — a base64 blob in a JSON
 * body is a third the size again and cannot be streamed.
 */
export class UpdateBrandingDto {
  @IsOptional() @IsString() @MaxLength(200) @Transform(trimToNull) name?: string | null;

  @IsOptional() @IsString() @MaxLength(200) @Transform(trimToNull) tagline?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trimToNull)
  registrationNumber?: string | null;

  @IsOptional() @IsString() @MaxLength(60) @Transform(trimToNull) phone?: string | null;

  @IsOptional() @IsString() @MaxLength(255) @Transform(trimToNull) email?: string | null;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trimToNull) address?: string | null;

  @IsOptional() @IsString() @MaxLength(255) @Transform(trimToNull) website?: string | null;

  @IsOptional()
  @Transform(toHexColor)
  @Matches(/^#[0-9a-f]{6}$/, { message: "primaryColor must be a #rrggbb colour." })
  primaryColor?: string | null;

  @IsOptional()
  @Transform(toHexColor)
  @Matches(/^#[0-9a-f]{6}$/, { message: "secondaryColor must be a #rrggbb colour." })
  secondaryColor?: string | null;

  @IsOptional()
  @Transform(toHexColor)
  @Matches(/^#[0-9a-f]{6}$/, { message: "textColor must be a #rrggbb colour." })
  textColor?: string | null;

  /** The brand accent — the curve, the icon discs, the badge rules. */
  @IsOptional()
  @Transform(toHexColor)
  @Matches(/^#[0-9a-f]{6}$/, { message: "accentColor must be a #rrggbb colour." })
  accentColor?: string | null;

  @IsOptional() @IsIn([...DOCUMENT_FONTS]) fontFamily?: DocumentFont;
}
