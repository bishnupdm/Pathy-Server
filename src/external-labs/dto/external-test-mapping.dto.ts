import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import { Transform } from "class-transformer";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { RECORD_STATUSES } from "../../database/entities/status.js";
import type { RecordStatus } from "../../database/entities/status.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * A decimal amount, as a string.
 *
 * Money crosses this boundary as text and stays text all the way to
 * PostgreSQL's NUMERIC, because a JSON number is a double and a double
 * cannot hold 0.1 (docs/DATABASE.md §2). The same pattern as
 * `orders/dto/order.dto.ts` and `billing/dto/billing.dto.ts`, repeated
 * rather than shared so no module's contract can be loosened by an edit
 * aimed at another's.
 */
const AMOUNT_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
const AMOUNT_MESSAGE = "must be a non-negative amount with at most two decimal places";

/** A volume in millilitres. Four decimal places, matching the column. */
const VOLUME_PATTERN = /^(?!0+(\.0+)?$)\d{1,10}(\.\d{1,4})?$/;
const VOLUME_MESSAGE = "must be a positive volume in millilitres";

const MAX_TURNAROUND_MINUTES = 5_256_000;

class ExternalTestMappingFieldsDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  @Transform(trimToNull)
  externalTestCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  @Transform(trimToNull)
  externalDescription?: string | null;

  /** What they charge. A string, never parsed to a number on the way in. */
  @IsOptional()
  @Matches(AMOUNT_PATTERN, { message: `cost ${AMOUNT_MESSAGE}` })
  cost?: string;

  /** Minutes. Overrides the laboratory's default where it differs. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_TURNAROUND_MINUTES)
  turnaroundMinutes?: number | null;

  /**
   * The specimen *they* ask for.
   *
   * Nothing plans a tube from this. `SamplesService.planForOrder` stays the
   * only thing that decides which specimens an order needs, and it reads the
   * internal test. These two columns are read by a human comparing the tube
   * in hand against what the receiving laboratory will accept.
   */
  @IsOptional() @IsUUID("4") sampleTypeId?: string | null;
  @IsOptional() @IsUUID("4") containerId?: string | null;

  @IsOptional()
  @Matches(VOLUME_PATTERN, { message: `minimumVolumeMl ${VOLUME_MESSAGE}` })
  minimumVolumeMl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  @Transform(trimToNull)
  handlingInstructions?: string | null;

  /**
   * Pre-select this laboratory for this test.
   *
   * It pre-selects and routes nothing. At most one preferred active mapping
   * exists per internal test — a partial unique index enforces it, and the
   * service moves the flag rather than letting the index refuse the write.
   */
  @IsOptional() @IsBoolean() isPreferred?: boolean;
}

export class CreateExternalTestMappingDto extends ExternalTestMappingFieldsDto {
  /** The internal test. The laboratory comes from the route. */
  @IsUUID("4") testId!: string;

  /** What they call it. Printed on a manifest, never on a patient's report. */
  @IsString() @MinLength(1) @MaxLength(200) @Transform(trim) externalTestName!: string;
}

export class UpdateExternalTestMappingDto extends ExternalTestMappingFieldsDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @Transform(trim)
  externalTestName?: string;
}

export class SetExternalTestMappingStatusDto {
  @IsIn([...RECORD_STATUSES]) status!: RecordStatus;
}

export class ExternalTestMappingQueryDto extends PaginationQueryDto {
  @IsOptional() @IsIn([...RECORD_STATUSES, "ALL"]) status?: RecordStatus | "ALL";
  @IsOptional() @IsUUID("4") testId?: string;
}
