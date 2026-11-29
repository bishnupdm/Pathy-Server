import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from "class-validator";
import { Transform } from "class-transformer";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { SAMPLE_STATUSES } from "../../database/entities/status.js";
import type { SampleStatus } from "../../database/entities/status.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * What every lifecycle transition may carry.
 *
 * Each transition appends a `sample_events` row, and these are that row's
 * client-supplied parts.
 *
 * `id` is the **event's** identity, not the sample's — the sample already
 * exists by the time anyone collects it. A device recording a collection
 * offline needs the event identified from the moment it happens, so that
 * replaying it after reconnection appends it once rather than twice
 * (docs/PHASES.md §16, docs/DATABASE.md §3).
 *
 * `eventTime` is when the thing happened, which is not when the server heard
 * about it. Defaulting to now is right for an online request and wrong for a
 * synchronised one, so a client that knows better may say so.
 */
class SampleEventFieldsDto {
  @IsOptional() @IsUUID("4") id?: string;

  @IsOptional() @IsDateString({ strict: true }) eventTime?: string;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trimToNull) notes?: string | null;
}

export class CollectSampleDto extends SampleEventFieldsDto {}

export class ReceiveSampleDto extends SampleEventFieldsDto {}

export class RejectSampleDto extends SampleEventFieldsDto {
  /**
   * Why the specimen is unusable — haemolysed, clotted, insufficient,
   * mislabelled.
   *
   * Required, and a CHECK constraint refuses a blank one at the database
   * too. A rejection with no reason is a dead end for whoever has to decide
   * whether to call the patient back.
   */
  @IsString() @MinLength(1) @MaxLength(500) @Transform(trim) reason!: string;

  /**
   * Draw a replacement.
   *
   * When true the server creates a fresh `PENDING` sample carrying the same
   * tests, linked back through `replaces_sample_id`. When false the tests
   * are left with no live sample, which is the right outcome when the
   * patient has gone home and reception must call them.
   */
  @IsOptional() @IsBoolean() recollect?: boolean;
}

/**
 * The collection worklist (docs/DESIGN.md §14).
 *
 * `search` matches the barcode, the order number and the patient — the three
 * things a technician has in hand. An exact barcode match is what a handheld
 * scanner produces, and it is the common case.
 */
export class SampleQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") orderId?: string;
  @IsOptional() @IsUUID("4") patientId?: string;
  @IsOptional() @IsUUID("4") branchId?: string;
  @IsOptional() @IsUUID("4") sampleTypeId?: string;

  /**
   * `OUTSTANDING` is the worklist's own default: everything still to be
   * drawn or received. It is a filter rather than a status, for the same
   * reason invoices have one — the screen's question spans two values, and
   * answering it client-side would filter a page after pagination and make
   * the row count a lie.
   */
  @IsOptional()
  @IsIn([...SAMPLE_STATUSES, "ALL", "OUTSTANDING"])
  status?: SampleStatus | "ALL" | "OUTSTANDING";

  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
}
