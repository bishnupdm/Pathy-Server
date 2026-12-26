import { Transform, Type } from "class-transformer";
import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
} from "class-validator";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  PAYMENT_METHODS,
} from "../../database/entities/status.js";
import type {
  ExpenseCategory,
  ExpenseStatus,
  PaymentMethod,
} from "../../database/entities/status.js";

/** Positive, two decimals, and text all the way to NUMERIC. */
const AMOUNT = /^(?!0+(\.0{1,2})?$)\d{1,10}(\.\d{1,2})?$/;

/** Trimmed, and a blank is "nothing there" rather than an empty string. */
const Blank = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() || null : value,
  );

class ExpenseFieldsDto {
  @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) expenseDate!: string;
  @IsIn(EXPENSE_CATEGORIES) category!: ExpenseCategory;
  @Matches(AMOUNT, { message: "amount must be more than zero, with at most two decimal places" })
  amount!: string;
  @IsIn(PAYMENT_METHODS) method!: PaymentMethod;
  @IsOptional() @Blank() @IsString() @MaxLength(200) paidTo?: string | null;
  @IsOptional() @Blank() @IsString() @MaxLength(100) reference?: string | null;
  @IsOptional() @Blank() @IsString() @MaxLength(500) note?: string | null;
}

export class CreateExpenseDto extends ExpenseFieldsDto {
  @IsUUID("4") branchId!: string;
}

/** The whole record again: a correction states what is right. */
export class UpdateExpenseDto extends ExpenseFieldsDto {
  /** The version being corrected. Somebody else's change since is a 409. */
  @Type(() => Number) @IsInt() @Min(1) expectedVersion!: number;
}

export class VoidExpenseDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;
}

export const EXPENSE_SORTS = ["NEWEST", "OLDEST", "LARGEST"] as const;

export class ExpenseQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;
  @IsOptional() @IsIn(EXPENSE_CATEGORIES) category?: ExpenseCategory;
  @IsOptional() @IsIn(PAYMENT_METHODS) method?: PaymentMethod;
  @IsOptional() @IsIn([...EXPENSE_STATUSES, "ALL"]) status?: ExpenseStatus | "ALL";
  @IsOptional() @IsIn(EXPENSE_SORTS) sort?: (typeof EXPENSE_SORTS)[number];
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
}
