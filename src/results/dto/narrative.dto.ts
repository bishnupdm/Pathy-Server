import { Transform } from "class-transformer";
import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * The four sections of a narrative report (docs/PHASES.md Phase 11.4).
 *
 * The same four `narrative_templates` carries (docs/DATABASE.md §16.1), so
 * a template drops into a result with no mapping step.
 *
 * **Plain text with explicit paragraph breaks**, never rich-text markup. A
 * released report has to render identically years later, and an editor's
 * serialisation is not a stable format to promise that against. The cap is
 * generous because a histopathology microscopy section genuinely runs to
 * pages.
 */
export class SaveNarrativeResultDto {
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  @Transform(trimToNull)
  grossDescription?: string | null;

  @IsOptional() @IsString() @MaxLength(20000) @Transform(trimToNull) microscopy?: string | null;

  /** The diagnosis. Required before the report can be submitted. */
  @IsOptional() @IsString() @MaxLength(20000) @Transform(trimToNull) impression?: string | null;

  @IsOptional() @IsString() @MaxLength(20000) @Transform(trimToNull) note?: string | null;

  /** The `revision` of the sheet this was typed on. Refused if it has moved. */
  @IsOptional() @IsString() @MaxLength(64) expectedRevision?: string;
}

export class SubmitNarrativeResultDto extends SaveNarrativeResultDto {}

/** Amending a verified report: the corrected sections plus a reason. */
export class AmendNarrativeResultDto extends SaveNarrativeResultDto {
  @IsString() @MinLength(1) @MaxLength(2000) @Transform(trim) reason!: string;
}

/**
 * Applying a template.
 *
 * The server copies the template's four sections into the draft — it never
 * stores which template was used. A result pointing at a template row would
 * change wording whenever somebody edited the template, which is what
 * §16.1 exists to prevent. Once applied, the text is the pathologist's to
 * edit freely.
 */
export class ApplyNarrativeTemplateDto {
  @IsUUID("4") narrativeTemplateId!: string;
}
