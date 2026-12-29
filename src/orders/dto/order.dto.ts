import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Min,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import {
  ORDER_ITEM_STATUSES,
  ORDER_PRIORITIES,
  ORDER_STATUSES,
} from "../../database/entities/status.js";
import type {
  OrderItemStatus,
  OrderPriority,
  OrderStatus,
} from "../../database/entities/status.js";

/**
 * A decimal amount, as a string.
 *
 * Money crosses this boundary as text and stays text all the way to
 * PostgreSQL's NUMERIC, because a JSON number is a double and a double
 * cannot hold 0.1 (docs/DATABASE.md §2). Validating the *shape* here means
 * nothing has to parse it to know it is safe to pass on.
 */
const AMOUNT_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
const AMOUNT_MESSAGE = "must be a non-negative amount with at most two decimal places";

/** How many lines one request may add. Generous for an order, bounded for a server. */
export const MAX_LINES = 100;

/**
 * One thing being ordered: a test, or a package.
 *
 * Exactly one of `testId` and `packageId` — an item that named both would be
 * ambiguous about what was charged, and the service refuses it rather than
 * guessing.
 */
export class OrderLineDto {
  @IsOptional() @IsUUID("4") testId?: string;
  @IsOptional() @IsUUID("4") packageId?: string;

  /**
   * A discount on this line, as a decimal string.
   *
   * Never a percentage: a percentage has to be multiplied out somewhere, and
   * the only place that can be done without a rounding decision is in front
   * of the person making it.
   */
  @IsOptional()
  @Matches(AMOUNT_PATTERN, { message: `discount ${AMOUNT_MESSAGE}` })
  discount?: string;
}

export class CreateOrderDto {
  /**
   * The client may mint the order's UUID, as it may a patient's or a
   * visit's: order creation is required to work offline (docs/PRD.md §8), so
   * the record needs an identity before it reaches the server. Re-sending
   * one already stored returns that order rather than creating a second.
   */
  @IsOptional() @IsUUID("4") id?: string;

  /**
   * The visit this order belongs to.
   *
   * The patient and the branch are taken **from the visit**, not from the
   * request: an order happens wherever the attendance did, and for whoever
   * attended. Accepting either separately would let a caller file an order
   * against the wrong patient by sending a mismatched pair.
   */
  @IsUUID("4") visitId!: string;

  @IsOptional() @IsIn(ORDER_PRIORITIES) priority?: OrderPriority;

  @IsArray()
  @ArrayMinSize(1, { message: "an order must contain at least one test or package" })
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  items!: OrderLineDto[];
}

/** Lines added to an order that already exists. */
export class AddOrderItemsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  items!: OrderLineDto[];
}

export class UpdateOrderDto {
  @IsOptional() @IsIn(ORDER_PRIORITIES) priority?: OrderPriority;

  /** Optimistic concurrency, as on a patient or visit (docs/DATABASE.md §38). */
  @IsOptional() @IsInt() @Min(1) expectedVersion?: number;
}

/**
 * Status changes that are **not** cancellation.
 *
 * Cancelling has its own endpoint because it has its own permission:
 * `order:cancel` is deliberately separate from `order:update` in the
 * catalogue, and one route cannot demand different permissions for
 * different bodies.
 */
export class SetOrderStatusDto {
  @IsIn(ORDER_STATUSES.filter((status) => status !== "CANCELLED"))
  status!: Exclude<OrderStatus, "CANCELLED">;
}

export class SetOrderItemStatusDto {
  @IsIn(ORDER_ITEM_STATUSES) status!: OrderItemStatus;
}

export class UpdateOrderItemDto {
  @Matches(AMOUNT_PATTERN, { message: `discount ${AMOUNT_MESSAGE}` }) discount!: string;
}

/**
 * How a list of orders is read. `URGENT` puts STAT and then urgent orders
 * first while they are still open; a finished one is no longer waiting.
 */
export const ORDER_SORTS = ["NEWEST", "OLDEST", "URGENT"] as const;
export type OrderSort = (typeof ORDER_SORTS)[number];

/** `NONE`: nothing billed yet. `DUE`: billed, with money still owed. `PAID`: settled. */
export const ORDER_BILLS = ["NONE", "DUE", "PAID"] as const;
export type OrderBill = (typeof ORDER_BILLS)[number];

export class OrderQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") patientId?: string;
  @IsOptional() @IsUUID("4") visitId?: string;

  /**
   * Narrows to one branch. Omitting it lists every branch this membership
   * may act in — which is not the same as every branch in the laboratory.
   */
  @IsOptional() @IsUUID("4") branchId?: string;

  /** `LIVE` is every status but cancelled. */
  @IsOptional() @IsIn([...ORDER_STATUSES, "ALL", "LIVE"]) status?: OrderStatus | "ALL" | "LIVE";
  @IsOptional() @IsIn(ORDER_PRIORITIES) priority?: OrderPriority;

  /** The visit's referring doctor. */
  @IsOptional() @IsUUID("4") doctorId?: string;

  /** Needs `billing:read` as well: it says who owes money. */
  @IsOptional() @IsIn(ORDER_BILLS) bill?: OrderBill;

  @IsOptional() @IsIn(ORDER_SORTS) sort?: OrderSort;

  /** Inclusive calendar-date bounds on when the order was placed. */
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
}

export { AMOUNT_PATTERN };
