import { Type } from "class-transformer";
import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * One parameter's value, as the technician typed it.
 *
 * A **string**, whatever the parameter's data type. A numeric value crosses
 * the API as text and is parsed by PostgreSQL into NUMERIC, never by
 * JavaScript into a double — the same rule money follows
 * (docs/DATABASE.md §2). `24.05` typed on a keyboard must be `24.05` on the
 * report.
 *
 * `null` clears a value that was entered by mistake. It is distinct from
 * omitting the parameter, which leaves whatever is stored alone.
 */
export class ResultValueDto {
  @IsUUID("4") testParameterId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trimToNull)
  value?: string | null;

  /**
   * What the sheet showed when it was opened, `null` for blank.
   *
   * With it, a value somebody else has changed meanwhile is refused instead
   * of overwritten. Without it the write is unconditional.
   */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trimToNull)
  was?: string | null;

  /**
   * The unit written beside the box. A number typed for one unit is refused
   * once the test is entered in another, instead of being read as that one.
   */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Transform(trimToNull)
  unit?: string | null;
}

/**
 * The unit to enter one parameter in from now on, for every patient.
 *
 * Named by its code, which is one parameter's own within its test, so the
 * activity log says which one it was.
 */
export class ChangeUnitDto {
  @IsString() @MinLength(1) @MaxLength(50) @Transform(trim) parameter!: string;
  @IsString() @MinLength(1) @MaxLength(50) @Transform(trim) unit!: string;
}

/** Values keyed in against one ordered test. Saved as drafts. */
export class SaveResultsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ResultValueDto)
  values!: ResultValueDto[];
}

/**
 * Submission (docs/PHASES.md Phase 11.2).
 *
 * `values` is optional because a technician may submit what was already
 * saved. It is accepted because the common path is typing and submitting in
 * one action, and splitting that into two requests would leave a window in
 * which the saved draft and the screen disagree.
 */
export class SubmitResultsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ResultValueDto)
  values?: ResultValueDto[];
}

/**
 * The record of a critical value having been telephoned through
 * (docs/PHASES.md Phase 11.2).
 *
 * Every field is the requirement, not decoration: who was informed, when,
 * and what they repeated back. Who made the call is taken from the
 * authenticated user and is never accepted from a client.
 */
export class AcknowledgeCriticalValueDto {
  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) notifiedPerson!: string;

  /**
   * When the call was made, which is not when the server heard about it.
   * Defaults to now.
   */
  @IsOptional() @IsDateString({ strict: true }) notifiedAt?: string;

  /**
   * The clinician repeating the value back — what catches a number misheard
   * over a bad line. A CHECK constraint refuses a blank one at the database
   * too.
   */
  @IsString() @MinLength(1) @MaxLength(2000) @Transform(trim) readBack!: string;
}

/**
 * Verification carries no payload, which is why there is no DTO for it.
 *
 * The verifier is the authenticated user and is never accepted from a
 * client, and who may verify is a rule about *which* user that is — not
 * something a body can state. A note field was considered and left out:
 * there is nowhere truthful to store one. Verification writes no
 * `result_versions` row (see `ResultsService.verify`), so a note would
 * have had to be discarded or bolted onto a row that says something else.
 */

/**
 * Sending a sheet back to the technician — the "request corrections" of
 * docs/PRD.md §4.
 *
 * The reason is required and is stored on the version row that records the
 * withdrawal. A rejection with no reason gives the bench nothing to act
 * on, which is how a result comes back twice.
 */
export class RejectResultsDto {
  @IsString() @MinLength(1) @MaxLength(2000) @Transform(trim) reason!: string;
}

/**
 * Amending a verified result (docs/PHASES.md Phase 11.5).
 *
 * A new `result_versions` row carrying a reason — never an edit in place.
 * `values` names only the parameters actually being corrected: the rest of
 * the panel stands, and re-stating a value nobody changed would drag it
 * back through verification for nothing.
 */
export class AmendResultsDto {
  @IsString() @MinLength(1) @MaxLength(2000) @Transform(trim) reason!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ResultValueDto)
  values!: ResultValueDto[];
}
