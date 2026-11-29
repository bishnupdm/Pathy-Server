import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";
import { Transform, Type } from "class-transformer";

import type { ApiMeta } from "./api-response.js";

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

/**
 * Query parameters shared by every paginated list.
 *
 * Offset pagination: administrative and operational tables alike need a
 * result count and the ability to jump to a page, which a cursor cannot
 * give. Offset's weakness — drift when rows are inserted mid-pagination —
 * is tolerable at the scale these lists reach. High-volume or
 * concurrently-changing lists may use cursors instead; the envelope provides
 * for both.
 *
 * Filters that apply to one kind of list only — a record status, a date —
 * are added by a subclass rather than kept here, so no endpoint advertises a
 * parameter it silently ignores.
 */
export class PaginationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  /**
   * Capped so a caller cannot ask for the entire table in one request —
   * an unbounded page size is a denial-of-service surface on a large tenant.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  pageSize?: number;

  /** Free-text search. What it matches is the list's own business. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value))
  search?: string;
}

export interface Paginated<T> {
  readonly rows: readonly T[];
  readonly meta: ApiMeta;
}

export function paginationOf(query: PaginationQueryDto): {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
} {
  const page = query.page ?? 1;
  const pageSize = Math.min(query.pageSize ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

export function paginatedMeta(page: number, pageSize: number, total: number): ApiMeta {
  return { page, pageSize, total, hasMore: page * pageSize < total };
}
