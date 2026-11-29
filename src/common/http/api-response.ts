import type { ApiErrorCode } from "./api-error-code.js";

/**
 * Response envelope — the API's success/error contract.
 *
 * Every successful response is `{ data, meta? }`. The envelope exists so that
 * list responses can carry pagination and, from Phase 14, the incremental
 * synchronisation cursor, without reshaping payloads that clients already
 * consume (docs/ARCHITECTURE.md §14).
 *
 * Every failure is `{ error }`. Error bodies never carry stack traces,
 * SQL, or internal identifiers — see `AllExceptionsFilter`.
 */

/**
 * Envelope metadata. Extended per phase; all fields stay optional.
 *
 * Two pagination styles are provided for, because they answer different
 * questions. Offset pagination (`page`/`pageSize`/`total`) is what the dense
 * administrative tables need — a result count and the ability to jump to a
 * page. Cursor pagination is for high-volume or concurrently-changing lists,
 * and for the incremental synchronisation of Phase 14
 * (docs/ARCHITECTURE.md §14), where stability under inserts matters more than
 * page numbers.
 *
 * A response uses one or the other, never both.
 */
export interface ApiMeta {
  /** Offset pagination: 1-based page number. */
  readonly page?: number;
  /** Offset pagination: records per page. */
  readonly pageSize?: number;
  /** Total matching records. */
  readonly total?: number;
  /** Cursor pagination: opaque cursor for the next page. */
  readonly cursor?: string;
  /** Whether more records follow the current page. Set by both styles. */
  readonly hasMore?: boolean;
}

export interface ApiSuccessBody<T> {
  readonly data: T;
  readonly meta?: ApiMeta;
}

export interface ApiErrorBody {
  readonly error: {
    readonly code: ApiErrorCode;
    readonly message: string;
    /** Field-level validation failures. Never internal diagnostics. */
    readonly details?: readonly string[];
    readonly requestId: string;
    readonly path: string;
    readonly timestamp: string;
  };
}

/**
 * Return this from a handler to attach `meta` to the envelope.
 *
 * A handler that returns a plain value is wrapped as `{ data: value }`.
 *
 *   return withMeta(patients, { cursor, hasMore: true });
 */
export class ApiPayload<T> {
  constructor(
    readonly data: T,
    readonly meta?: ApiMeta,
  ) {}
}

export function withMeta<T>(data: T, meta: ApiMeta): ApiPayload<T> {
  return new ApiPayload(data, meta);
}
