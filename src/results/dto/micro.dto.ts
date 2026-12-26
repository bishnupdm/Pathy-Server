import { Type } from "class-transformer";
import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";

import { CULTURE_RESULTS, SUSCEPTIBILITIES } from "../../database/entities/status.js";
import type { CultureResult, Susceptibility } from "../../database/entities/status.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * One cell of the susceptibility grid.
 *
 * A cell that is not sent is a drug that was **not tested**, which is a
 * real and common statement and different from an organism that was
 * resistant to it. There is deliberately no fourth interpretation for it:
 * the grid is sparse, and an absent row says so.
 */
export class SusceptibilityDto {
  @IsUUID("4") antibioticId!: string;

  @IsIn([...SUSCEPTIBILITIES]) interpretation!: Susceptibility;

  /**
   * The MIC, where one was measured — `≤0.5`, `>16`, `2`.
   *
   * A string, and not because of the money rule: the inequality is part of
   * the measurement and nothing computes with it.
   */
  @IsOptional() @IsString() @MaxLength(50) @Transform(trimToNull) mic?: string | null;
}

/** One organism isolated from the culture, with how it answered the panel. */
export class IsolateDto {
  @IsUUID("4") organismId!: string;

  @IsOptional() @IsString() @MaxLength(100) @Transform(trimToNull) colonyCount?: string | null;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trimToNull) note?: string | null;

  @IsOptional() @IsInt() @Min(0) displayOrder?: number;

  @IsOptional()
  @IsArray()
  // A panel of 60 drugs against one organism is already far past what any
  // laboratory reports; the cap is a denial-of-service bound, not a clinical
  // opinion.
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => SusceptibilityDto)
  susceptibilities?: SusceptibilityDto[];
}

/**
 * A culture as the bench keys it in (docs/PHASES.md Phase 11.3).
 *
 * The **whole sheet** every time, not a patch. A culture is one statement —
 * what grew, how much, and how each isolate answered its panel — and
 * sending half of it would leave the grid saying something nobody meant.
 * That is also why there is no `DELETE`: removing an isolate is posting the
 * sheet without it.
 */
export class SaveMicroResultDto {
  @IsOptional() @IsIn([...CULTURE_RESULTS]) cultureResult?: CultureResult | null;

  @IsOptional() @IsString() @MaxLength(100) @Transform(trimToNull) colonyCount?: string | null;

  @IsOptional() @IsString() @MaxLength(4000) @Transform(trimToNull) note?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => IsolateDto)
  isolates?: IsolateDto[];

  /** The `revision` of the sheet this was typed on. Refused if it has moved. */
  @IsOptional() @IsString() @MaxLength(64) expectedRevision?: string;
}

/**
 * Submission.
 *
 * Carries the sheet for the same reason `SubmitResultsDto` does: typing and
 * submitting is one action, and splitting it into two requests leaves a
 * window in which the saved draft and the screen disagree.
 */
export class SubmitMicroResultDto extends SaveMicroResultDto {}

/**
 * Amending a verified culture.
 *
 * The corrected sheet plus a reason. Unlike a quantitative amendment, which
 * names only the parameters that moved, this carries the whole grid —
 * because the grid is one statement and "these three isolates, this panel"
 * cannot be expressed as a list of changed cells without saying which
 * isolates were dropped.
 */
export class AmendMicroResultDto extends SaveMicroResultDto {
  @IsString() @MinLength(1) @MaxLength(2000) @Transform(trim) reason!: string;
}
