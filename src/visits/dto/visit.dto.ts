import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from "class-validator";
import { Transform } from "class-transformer";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { VISIT_STATUSES } from "../../database/entities/status.js";
import type { VisitStatus } from "../../database/entities/status.js";

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

export class CreateVisitDto {
  /**
   * The client may mint the visit's UUID, for the same reason a patient's
   * may be minted: visit creation is required to work offline
   * (docs/PRD.md §8), and a record created on a device needs an identity
   * before it reaches the server. Re-sending one already stored returns that
   * visit rather than creating a second.
   */
  @IsOptional() @IsUUID("4") id?: string;

  @IsUUID("4") patientId!: string;

  /**
   * Which branch the visit happens at.
   *
   * Checked against the branches this membership may act in, never trusted
   * (docs/MULTI_TENANCY.md §11). Optional only because a membership with
   * exactly one branch has nothing to choose — the server fills it in rather
   * than making every client restate the obvious.
   */
  @IsOptional() @IsUUID("4") branchId?: string;

  @IsOptional() @IsUUID("4") doctorId?: string | null;

  /** Defaults to now. Supplied when recording a visit after the fact. */
  @IsOptional() @IsDateString() visitDate?: string;

  @IsOptional() @IsString() @MaxLength(2000) @Transform(trimToNull) notes?: string | null;
}

export class UpdateVisitDto {
  @IsOptional() @IsUUID("4") doctorId?: string | null;
  @IsOptional() @IsDateString() visitDate?: string;
  @IsOptional() @IsString() @MaxLength(2000) @Transform(trimToNull) notes?: string | null;

  /** Optimistic concurrency, as on a patient (docs/DATABASE.md §38). */
  @IsOptional() @IsInt() @Min(1) expectedVersion?: number;
}

export class SetVisitStatusDto {
  @IsIn(VISIT_STATUSES) status!: VisitStatus;
}

export class VisitQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") patientId?: string;

  /**
   * Narrows to one branch. Omitting it lists every branch this membership
   * may act in — which is not the same as every branch in the laboratory.
   */
  @IsOptional() @IsUUID("4") branchId?: string;

  @IsOptional() @IsIn([...VISIT_STATUSES, "ALL"]) status?: VisitStatus | "ALL";

  /** Inclusive calendar-date bounds on `visitDate`. */
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
}
