import { SetMetadata } from "@nestjs/common";

export const REQUEST_COST_KEY = "auth:request-cost";

/**
 * How many ordinary requests this one counts as (`RequestLimitService`).
 *
 * For work far heavier than reading a record: drawing a PDF opens a page in a
 * browser every laboratory shares. Zero is not counted at all.
 */
export const RequestCost = (cost: number) => SetMetadata(REQUEST_COST_KEY, cost);

/** Drawing one PDF, or reading in a whole file. */
export const HEAVY = 20;
