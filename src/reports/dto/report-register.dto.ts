import { IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { Transform } from "class-transformer";

import { PaginationQueryDto } from "../../common/http/pagination.dto.js";
import { ORDER_PRIORITIES } from "../../database/entities/status.js";
import type { OrderPriority } from "../../database/entities/status.js";

/**
 * How far an order has got towards a report the patient can hold.
 *
 * ## Why this is not `ReportStatus`
 *
 * `reports.status` has three values and a report row only exists once
 * somebody has generated one. The register's question is the earlier one a
 * reception desk asks all day — *where is this registration up to* — and
 * two of its answers (`NEW`, `IN_PROGRESS`) describe orders for which no
 * report row exists at all. A list keyed on `reports` can only ever show
 * the tail of the day.
 *
 * So the stage is **derived**, in PostgreSQL, from the three records that
 * actually move: the order's live test lines, what has been reported
 * against them (`order_item_results`), and the report once there is one.
 * Nothing is stored; there is no fourth status column to drift from the
 * three that already exist (the rule `SAMPLE_STATUSES` is written under).
 *
 * The five, in the order the work happens:
 *
 * - `NEW` — registered, and nobody has stated a finding on any line yet.
 * - `IN_PROGRESS` — at least one line has a stated value or a draft
 *   carrying one, and the order is not finished.
 * - `FINAL` — every live test line is reported, or a report has been
 *   generated. Ready to go out, not yet gone.
 * - `SIGNED_OFF` — a report has been released. It may still need sending.
 * - `AMENDED` — released, then superseded by a newer version that has not
 *   been released. **Its own stage rather than a flag on `SIGNED_OFF`**,
 *   for the reason the reports screen already gives `AMENDED` the rejected
 *   tone: the patient is holding a document the laboratory no longer
 *   stands behind, and a register that filed that under "signed off" would
 *   hide the most urgent row of the day.
 */
export const REGISTER_STAGES = ["NEW", "IN_PROGRESS", "FINAL", "SIGNED_OFF", "AMENDED"] as const;
export type RegisterStage = (typeof REGISTER_STAGES)[number];

/**
 * Oldest first is the default, and deliberately the opposite of every other
 * list screen — the same choice `WorklistService` makes and for the same
 * reason. A register is read to find what has been waiting longest, not to
 * admire the most recent registration.
 *
 * `URGENT` is oldest first with STAT and then urgent registrations above the
 * rest. A released report is no longer waiting, so its priority stops
 * counting. The screen asks for this one.
 */
export const REGISTER_SORTS = ["OLDEST", "NEWEST", "URGENT"] as const;
export type RegisterSort = (typeof REGISTER_SORTS)[number];

/** `UNSENT`: released, and the current version has not been sent. */
export const REGISTER_DELIVERIES = ["UNSENT"] as const;
export type RegisterDelivery = (typeof REGISTER_DELIVERIES)[number];

/**
 * What the register is asked for.
 *
 * `from` and `to` are the operator's **calendar dates**, sent by the
 * browser, because "today" is a question only the browser can answer — the
 * server has no idea what timezone the person reading the screen is in.
 * `DashboardQueryDto` says the same thing about its own `date`, and the
 * comparison below matches it exactly rather than inventing a second
 * reading of a date string.
 *
 * Every filter narrows and none widens. `branchId` in particular is
 * intersected with the membership's grant rather than substituted for it —
 * asking for another branch returns nothing, never somebody else's day.
 */
export class ReportRegisterQueryDto extends PaginationQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;

  /** Inclusive lower bound on the registration date. Defaults to `to`. */
  @IsOptional() @IsDateString({ strict: true }) from?: string;

  /** Inclusive upper bound. Defaults to `from`, so one date is one day. */
  @IsOptional() @IsDateString({ strict: true }) to?: string;

  @IsOptional() @IsIn([...REGISTER_STAGES, "ALL"]) stage?: RegisterStage | "ALL";

  @IsOptional() @IsIn([...ORDER_PRIORITIES]) priority?: OrderPriority;

  @IsOptional() @IsUUID("4") doctorId?: string;

  @IsOptional() @IsIn([...REGISTER_DELIVERIES]) delivery?: RegisterDelivery;

  @IsOptional() @IsIn([...REGISTER_SORTS]) sort?: RegisterSort;
}

/**
 * The counts behind the tab row and the statistics panel.
 *
 * Deliberately a separate request from the list rather than extra keys on
 * `ApiMeta`: the list endpoint stays an ordinary paginated list of the
 * shape `docs/API.md` describes, and the figures are one `count(*) FILTER`
 * query for all of them — the construction `DashboardService` already uses,
 * for the reason it gives (five list calls to render one strip is five
 * pages of rows nobody reads).
 */
export class ReportRegisterSummaryQueryDto {
  @IsOptional() @IsUUID("4") branchId?: string;
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
  @IsOptional() @IsUUID("4") doctorId?: string;
  @IsOptional() @IsIn([...ORDER_PRIORITIES]) priority?: OrderPriority;
  @IsOptional() @IsIn([...REGISTER_DELIVERIES]) delivery?: RegisterDelivery;

  /**
   * Narrowed by the same search the list is narrowed by, and by every
   * filter **except the stage** — which is the thing being counted. A tab
   * row whose counts described the whole day while the list below it
   * described a search would be two answers to one question.
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value))
  search?: string;
}
