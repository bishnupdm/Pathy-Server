import { IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from "class-validator";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { holds, Lines, Trimmed } from "./rules.js";

/** Ten digits is a mobile number here; fifteen is the longest there is, with its country. */
const IsMobile = holds("Enter a mobile number we can call, with all 10 digits.", (value) => {
  if (typeof value !== "string" || !/^\+?[\d\s()-]{10,30}$/.test(value)) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 10 && digits <= 15;
});

export class NewTicketDto {
  @Trimmed()
  @IsString()
  @IsNotEmpty({ message: "Say what the problem is about." })
  @MaxLength(120)
  subject!: string;

  @Lines()
  @IsString()
  @IsNotEmpty({ message: "Say what happened." })
  @MaxLength(2_000)
  message!: string;

  /** Asked for each time: whoever raises it may not be who the account names. */
  @Trimmed() @IsMobile() phone!: string;

  /** The request id of what broke, when that is what the ticket is about. */
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{8,128}$/) reference?: string;
}

export const TICKET_STATES = ["open", "resolved"] as const;

export class TicketQueryDto extends PaginationQueryDto {
  @IsOptional() @IsIn(TICKET_STATES) state?: (typeof TICKET_STATES)[number];
}

export class ResolveTicketDto {
  /** The laboratory reads it. */
  @IsOptional() @Lines() @IsString() @MaxLength(2_000) answer = "";
}
