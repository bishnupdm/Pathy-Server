import { IsIn, IsInt, IsNumberString, IsOptional, Min } from "class-validator";
import { Type } from "class-transformer";

/**
 * A reference range is **never edited in place**.
 *
 * Creating one supersedes the range it replaces, and a change submits a new
 * set of bounds rather than patching the old row — a result reported last
 * year was interpreted against last year's range, and reprinting that report
 * must still show that interpretation (docs/DATABASE.md §13, §43).
 *
 * Bounds are nullable because real ranges are often one-sided: a parameter
 * may have an upper limit and no meaningful lower one.
 */
export class CreateReferenceRangeDto {
  @IsOptional()
  @IsIn(["MALE", "FEMALE", "OTHER", "ANY"])
  gender?: "MALE" | "FEMALE" | "OTHER" | "ANY";

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) ageMin?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) ageMax?: number;

  @IsOptional() @IsIn(["DAY", "MONTH", "YEAR"]) ageUnit?: "DAY" | "MONTH" | "YEAR";

  @IsOptional() @IsNumberString({}, { message: "lowValue must be a decimal" }) lowValue?: string;
  @IsOptional() @IsNumberString({}, { message: "highValue must be a decimal" }) highValue?: string;
  @IsOptional()
  @IsNumberString({}, { message: "criticalLow must be a decimal" })
  criticalLow?: string;
  @IsOptional()
  @IsNumberString({}, { message: "criticalHigh must be a decimal" })
  criticalHigh?: string;
}
