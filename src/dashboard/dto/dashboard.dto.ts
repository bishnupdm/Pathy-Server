import { IsDateString, IsOptional, IsUUID } from "class-validator";

/**
 * What the dashboard is asked for (docs/PHASES.md §25).
 *
 * `date` is the operator's **calendar date**, sent by the browser, because
 * "today" is a question only the browser can answer: the server has no idea
 * what timezone the person reading the screen is in. The samples worklist
 * already works this way, and the comparison below matches it exactly
 * rather than inventing a second interpretation of a date string.
 */
export class DashboardQueryDto {
  @IsOptional()
  @IsDateString({ strict: true })
  date?: string;

  /**
   * Narrow to one branch. Asking for a branch outside the grant narrows the
   * result to nothing rather than widening it — the authorised-branch
   * predicate still stands underneath.
   */
  @IsOptional()
  @IsUUID()
  branchId?: string;
}
