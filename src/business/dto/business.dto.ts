import { IsDateString, IsIn, IsOptional, IsUUID } from "class-validator";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";

/** Inclusive calendar dates, either of which may be left open. */
export class BusinessQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
}

export const REFERRAL_SORTS = ["BILLED", "CASES", "DUE", "NAME"] as const;

export class ReferralQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
  @IsOptional() @IsIn(REFERRAL_SORTS) sort?: (typeof REFERRAL_SORTS)[number];
}
