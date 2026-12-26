import { IsISO8601, IsOptional, IsUUID, Matches } from "class-validator";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";

export class AuditQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;

  /** One or several of the names `audit-targets.ts` uses, comma-separated. */
  @IsOptional()
  @Matches(/^[a-z-]{1,40}(,[a-z-]{1,40}){0,19}$/, { message: "entity is not recognised" })
  entity?: string;

  /** Instants, so the reader's own midnight decides where a day ends. */
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  /** Exclusive. */
  @IsOptional() @IsISO8601({ strict: true }) before?: string;
}
