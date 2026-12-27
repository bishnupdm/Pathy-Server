import { Type } from "class-transformer";
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from "class-validator";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { CYCLES } from "../billing/charges.service.js";
import type { Cycle } from "../billing/charges.service.js";
import { isGstin, STATES } from "../billing/gst.js";
import { BlankIsNull, given, holds, Lines, Trimmed } from "./rules.js";

/** One sentence, whichever way the number is wrong. */
const Whole = (what: string, least: number, most: number) =>
  holds(
    `Enter ${what} as a whole number, ${String(least)} to ${most.toLocaleString("en-IN")}.`,
    (value) => Number.isInteger(value) && Number(value) >= least && Number(value) <= most,
  )();
const Branches = () => Whole("the most branches", 1, 1_000);
const Cases = () => Whole("the most cases", 1, 10_000_000);

const AMOUNT = /^\d{1,8}(\.\d{1,2})?$/;
/** More than nothing: at least one digit that is not a zero. */
const PRICE = /^(?=.*[1-9])\d{1,8}(\.\d{1,2})?$/;

const IsGstin = holds(
  "That is not a valid GSTIN. Check each character.",
  (value) => typeof value === "string" && isGstin(value),
);
/** Its first two digits are the state it was given in. */
const IsOfTheState = holds(
  "The GSTIN is from another state. Check the state or the GSTIN.",
  (value, args) => String(value).startsWith((args?.object as BillingDetailsDto).stateCode),
);

export class SettingsDto {
  @Trimmed() @IsString() @MaxLength(200) sellerName!: string;
  @Lines() @IsString() @MaxLength(500) sellerAddress!: string;
  @Trimmed()
  @ValidateIf((_, value) => value !== "")
  @IsEmail({}, { message: "Enter a valid email address." })
  @MaxLength(255)
  sellerEmail!: string;
  @Trimmed() @IsString() @MaxLength(30) sellerPhone!: string;
  @BlankIsNull() @ValidateIf(given) @IsGstin() sellerGstin!: string | null;
  @BlankIsNull()
  @ValidateIf(given)
  @Matches(/^\d{4,8}$/, { message: "The SAC code is 4 to 8 digits." })
  sacCode!: string | null;
  @Matches(/^\d{1,2}(\.\d{1,2})?$/, { message: "Enter the tax rate as a number, like 18." })
  taxRate!: string;
  @Trimmed()
  @Matches(/^[A-Z0-9]{0,3}$/, { message: "The invoice prefix is up to 3 letters or digits." })
  invoicePrefix!: string;
  @Whole("the days of grace", 0, 60) graceDays!: number;
  @ValidateIf(given) @Whole("the days records are kept", 0, 7_300) keepClosedDays!: number | null;
}

export class PlanDto {
  @Trimmed() @IsString() @IsNotEmpty({ message: "Name the plan." }) @MaxLength(80) name!: string;
  @Trimmed() @IsString() @MaxLength(300) description!: string;
  @ValidateIf((plan: PlanDto) => plan.monthlyPrice !== null || (plan.yearlyPrice ?? null) === null)
  @Matches(PRICE, { message: "Enter a price each month, each year, or both." })
  monthlyPrice!: string | null;
  @ValidateIf(given)
  @Matches(PRICE, { message: "Enter the yearly price as an amount, like 12000." })
  yearlyPrice!: string | null;
  /** Null is no limit. */
  @ValidateIf(given) @Branches() maxBranches!: number | null;
  @ValidateIf(given) @Cases() maxCasesPerMonth!: number | null;
  @IsBoolean() reportsIncluded!: boolean;
  /** On the price page. One that is not is still sold by an operator. */
  @IsBoolean() isPublic!: boolean;
  @Whole("the place on the price page", 0, 1_000) position!: number;
  @IsBoolean() active!: boolean;
}

export class ChoosePlanDto {
  @IsUUID() planId!: string;
  @IsIn(CYCLES) cycle!: Cycle;
}

/** An agreement made by hand (`ChargesService.agree`). */
export class SubscriptionDto extends ChoosePlanDto {
  @Matches(AMOUNT, { message: "Enter the price as an amount, like 1500." }) price!: string;
  @ValidateIf(given) @Branches() maxBranches!: number | null;
  @ValidateIf(given) @Cases() maxCasesPerMonth!: number | null;
  @IsBoolean() reportsIncluded!: boolean;
  @Matches(/^20\d{2}-\d{2}-\d{2}$/, { message: "Choose a date." })
  @IsISO8601({ strict: true }, { message: "There is no such date." })
  paidUntil!: string;
}

/** Who a laboratory's invoices are made out to. */
export class BillingDetailsDto {
  @Trimmed()
  @IsString()
  @IsNotEmpty({ message: "Enter the name for the invoice." })
  @MaxLength(200)
  name!: string;
  @Lines()
  @IsString()
  @IsNotEmpty({ message: "Enter the address for the invoice." })
  @MaxLength(500)
  address!: string;
  @IsIn(Object.keys(STATES), { message: "Choose the state." }) stateCode!: string;
  @BlankIsNull() @ValidateIf(given) @IsGstin() @IsOfTheState() gstin!: string | null;
}

export class PaidDto {
  @Trimmed()
  @IsString()
  @IsNotEmpty({ message: "Say how it was paid, like the transfer's reference number." })
  @MaxLength(120)
  reference!: string;
}

export const INVOICE_STATES = ["DUE", "PAID", "VOID"] as const;

export class InvoiceQueryDto extends PaginationQueryDto {
  @IsOptional() @IsIn(INVOICE_STATES) status?: (typeof INVOICE_STATES)[number];
  @IsOptional() @Type(() => String) @IsUUID() tenantId?: string;
}
