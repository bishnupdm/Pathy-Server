import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from "class-validator";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import {
  INVOICE_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from "../../database/entities/status.js";
import type {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
} from "../../database/entities/status.js";
import { MAX_LINES, OrderLineDto } from "../../orders/dto/order.dto.js";

/**
 * A decimal amount, as a string.
 *
 * Money crosses this boundary as text and stays text all the way to
 * PostgreSQL's NUMERIC, because a JSON number is a double and a double
 * cannot hold 0.1 (docs/DATABASE.md §2). Validating the *shape* here means
 * nothing has to parse it to know it is safe to pass on — and in particular,
 * nothing on the way in ever converts it to `number`.
 *
 * The same pattern as `orders/dto/order.dto.ts`, repeated rather than shared
 * so neither module's contract can be loosened by an edit aimed at the other.
 */
const AMOUNT_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
const AMOUNT_MESSAGE = "must be a non-negative amount with at most two decimal places";

/** A positive amount — the shape a payment must take. */
const POSITIVE_AMOUNT_PATTERN = /^(?!0+(\.0{1,2})?$)\d{1,10}(\.\d{1,2})?$/;

export class CreateInvoiceDto {
  /**
   * The client may mint the invoice's UUID, as it may an order's.
   *
   * Invoice *creation* is not an offline operation — settlement is
   * server-authoritative (docs/PRD.md §15) — but a client-minted id still
   * makes the request idempotent: a retry after a timeout returns the
   * invoice that was already issued rather than issuing a second one.
   */
  @IsOptional() @IsUUID("4") id?: string;

  /**
   * The order being billed.
   *
   * The branch, the subtotal and the order's own line discounts are taken
   * **from the order**, not from the request, exactly as an order takes its
   * patient and branch from its visit. There is no mismatched pair for a
   * caller to send, and no way to bill an amount the order does not say.
   */
  @IsUUID("4") orderId!: string;

  /**
   * A reduction allowed at the counter, **on top of** the discounts already
   * on the order's lines.
   *
   * Never a percentage: a percentage has to be multiplied out somewhere, and
   * the only place that can be done without a rounding decision is in front
   * of the person making it. The addition itself happens in PostgreSQL.
   */
  @IsOptional()
  @Matches(AMOUNT_PATTERN, { message: `additionalDiscount ${AMOUNT_MESSAGE}` })
  additionalDiscount?: string;

  /**
   * Tax, as an absolute amount.
   *
   * "Taxes if applicable" (docs/PHASES.md §15) — diagnostic services are
   * largely exempt in the jurisdiction this is built for, so there is no tax
   * engine here, only a field for the cases where something is charged.
   */
  @IsOptional()
  @Matches(AMOUNT_PATTERN, { message: `tax ${AMOUNT_MESSAGE}` })
  tax?: string;
}

/** The tests to add to a case and take off it, and which bill that replaces. */
export class ChangeCaseTestsDto {
  /**
   * An id for the bill that takes the old one's place. Sending the same one again
   * after an answer that never came changes nothing twice.
   */
  @IsOptional() @IsUUID("4") id?: string;

  /**
   * The bill the caller was looking at. Leave it out only when the case has none:
   * a bill raised or replaced since is refused rather than guessed at.
   */
  @IsOptional() @IsUUID("4") replaces?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  add?: OrderLineDto[];

  /** Lines of the case, by id. A package goes with every test in it. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LINES)
  @IsUUID("4", { each: true })
  remove?: string[];

  /**
   * The discount on the new bill, on top of the lines' own. Left out, it stays
   * what it was on the bill being replaced.
   */
  @IsOptional()
  @Matches(AMOUNT_PATTERN, { message: `additionalDiscount ${AMOUNT_MESSAGE}` })
  additionalDiscount?: string;
}

export class CreatePaymentDto {
  /** Client-minted id, for the same idempotency reason as an invoice's. */
  @IsOptional() @IsUUID("4") id?: string;

  /** The invoice being settled. Its branch and tenant are inherited from it. */
  @IsUUID("4") invoiceId!: string;

  /**
   * How much was received.
   *
   * Strictly positive, and the database refuses anything that would take the
   * invoice past its total — which is what makes two simultaneous payments
   * safe (see the Billing migration).
   */
  @Matches(POSITIVE_AMOUNT_PATTERN, {
    message: "amount must be a positive value with at most two decimal places",
  })
  amount!: string;

  @IsIn(PAYMENT_METHODS) method!: PaymentMethod;

  /** A UPI reference, a card approval code, a cheque number (docs/DESIGN.md §38). */
  @IsOptional() @MaxLength(100) reference?: string;

  /**
   * When the money changed hands, if not now.
   *
   * Accepted because a receipt is sometimes written up after the fact; the
   * server still stamps `created_at` itself, so the two can be compared.
   */
  @IsOptional() @IsDateString({ strict: true }) paidAt?: string;
}

/** Cancelling money needs a reason, as removing an expense does. */
export class VoidPaymentDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: "Say why this payment is being cancelled." })
  @MaxLength(300)
  reason!: string;
}

/** How long ago an invoice was raised, in days: `0_7`, `8_30`, `31_90`, over 90. */
export const INVOICE_AGES = ["0_7", "8_30", "31_90", "OVER_90"] as const;
export type InvoiceAge = (typeof INVOICE_AGES)[number];

export const INVOICE_SORTS = ["NEWEST", "OLDEST", "LARGEST_DUE"] as const;

export class InvoiceQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") orderId?: string;
  @IsOptional() @IsUUID("4") patientId?: string;

  /**
   * Narrows to one branch. Omitting it lists every branch this membership
   * may act in — which is not the same as every branch in the laboratory.
   */
  @IsOptional() @IsUUID("4") branchId?: string;

  @IsOptional()
  @IsIn([...INVOICE_STATUSES, "ALL", "OUTSTANDING"])
  status?: InvoiceStatus | "ALL" | "OUTSTANDING";

  /** Inclusive calendar-date bounds on when the invoice was raised. */
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;

  /**
   * The referring doctor — `visits.doctor_id`, not a column of the invoice
   * or the order it bills. An invoice has no referrer of its own; it bills
   * an order, which was placed on a visit, which names one or none.
   */
  @IsOptional() @IsUUID("4") doctorId?: string;

  @IsOptional() @IsIn(INVOICE_AGES) age?: InvoiceAge;
  @IsOptional() @IsIn(INVOICE_SORTS) sort?: (typeof INVOICE_SORTS)[number];
}

export class PaymentQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") invoiceId?: string;
  @IsOptional() @IsUUID("4") branchId?: string;
  @IsOptional() @IsIn(PAYMENT_METHODS) method?: PaymentMethod;
  @IsOptional() @IsIn([...PAYMENT_STATUSES, "ALL"]) status?: PaymentStatus | "ALL";

  /** Inclusive calendar-date bounds on when the money changed hands. */
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
}

/**
 * The stock a bill is being printed on
 * (docs/UI_IMPLEMENTATION_PLAN.md §T.5).
 *
 * ## Why this is a query parameter and not a setting
 *
 * The stock in the tray is a property of **the printer at that counter**,
 * not of the laboratory and not of the invoice. Two desks in one branch
 * routinely have different paper, so a stored per-branch value would be
 * wrong for one of them and a per-user one would follow a cashier to a
 * machine it does not describe.
 *
 * So the browser remembers what the machine in front of it is loaded with
 * and says so on each request. The default is A5, which is what the layout
 * is designed around.
 *
 * Portrait only. A bill in landscape is not something anybody asks for, and
 * an orientation control that nobody turns is a control that makes a screen
 * look configurable rather than being configurable.
 */
export const BILL_PAGE_SIZES = ["A5", "A4"] as const;
export type BillPageSize = (typeof BILL_PAGE_SIZES)[number];

export class BillRenderQueryDto {
  @IsOptional()
  @IsIn([...BILL_PAGE_SIZES])
  pageSize?: BillPageSize;
}
