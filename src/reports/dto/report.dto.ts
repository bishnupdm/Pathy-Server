import { Transform } from "class-transformer";
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { REPORT_STATUSES } from "../../database/entities/status.js";
import type { ReportStatus } from "../../database/entities/status.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

/**
 * Amending a released report (docs/PHASES.md Phase 12.2).
 *
 * The reason is the whole payload. What the new version *says* is whatever
 * the results say now — an amendment is not a chance to edit a document by
 * hand, it is a re-rendering of corrected findings, and the results
 * themselves were amended through Phase 11.5's own reasoned path.
 *
 * A CHECK constraint refuses a version after the first with no reason, so
 * this is the second of two places that rule holds.
 */
export class AmendReportDto {
  @IsString() @MinLength(1) @MaxLength(2000) @Transform(trim) reason!: string;
}

/**
 * The report list.
 *
 * `AWAITING_RELEASE` is a filter the API understands rather than something
 * a screen narrows a page with: it covers `GENERATED` and `AMENDED`
 * together — a document nobody has sent, and one whose released version has
 * been superseded — and both are work. Narrowing client-side would leave
 * the row count describing a different set from the rows.
 */
export class ReportQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;

  @IsOptional() @IsUUID("4") patientId?: string;

  @IsOptional()
  @IsIn([...REPORT_STATUSES, "AWAITING_RELEASE", "ALL"])
  status?: ReportStatus | "AWAITING_RELEASE" | "ALL";
}
