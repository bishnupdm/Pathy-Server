/**
 * Stable, machine-readable error codes.
 *
 * The HTTP status says how the transport failed; this code says what the
 * caller should do about it. The offline client depends on that distinction:
 * it must be able to tell a retryable failure from a terminal one without
 * parsing human-readable text (docs/PRD.md §13, docs/ARCHITECTURE.md §12).
 *
 * Codes are contract. Renaming one is a breaking API change — add a new code
 * instead.
 */
export const ApiErrorCode = {
  /** Request payload failed validation. Terminal — retrying will not help. */
  VALIDATION_FAILED: "VALIDATION_FAILED",
  /** No valid credentials were presented. */
  UNAUTHENTICATED: "UNAUTHENTICATED",
  /** Authenticated, but not permitted to perform this operation. */
  /** The password was right and this account also needs a code. */
  CODE_REQUIRED: "CODE_REQUIRED",
  FORBIDDEN: "FORBIDDEN",
  /** The requested resource does not exist, or is outside the caller's tenant. */
  NOT_FOUND: "NOT_FOUND",
  /** The request conflicts with current server state (including stale versions). */
  CONFLICT: "CONFLICT",
  /** The caller sent too many requests. Retryable after a delay. */
  RATE_LIMITED: "RATE_LIMITED",
  /** Unexpected server-side failure. Retryable. */
  INTERNAL_ERROR: "INTERNAL_ERROR",
  /** A dependency (database, storage) is unavailable. Retryable. */
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
  /**
   * The operation is sound but this deployment is not entitled to it.
   *
   * Distinct from `FORBIDDEN`, which is about the caller: the same request
   * from an administrator would be refused identically, and no change to a
   * role fixes it. Terminal for the client — retrying never helps — but it
   * is not an error in the request, which is why it carries its own code
   * rather than reusing a 4xx the offline client treats as a bad payload.
   */
  FEATURE_NOT_ENABLED: "FEATURE_NOT_ENABLED",
} as const;

export type ApiErrorCode = (typeof ApiErrorCode)[keyof typeof ApiErrorCode];

/**
 * Default code for an HTTP status, used when an exception does not name one.
 * Anything unmapped is treated as an internal error rather than guessed at.
 */
export function errorCodeForStatus(status: number): ApiErrorCode {
  switch (status) {
    case 400:
      return ApiErrorCode.VALIDATION_FAILED;
    case 401:
      return ApiErrorCode.UNAUTHENTICATED;
    case 403:
      return ApiErrorCode.FORBIDDEN;
    case 404:
      return ApiErrorCode.NOT_FOUND;
    case 402:
      return ApiErrorCode.FEATURE_NOT_ENABLED;
    case 409:
      return ApiErrorCode.CONFLICT;
    case 429:
      return ApiErrorCode.RATE_LIMITED;
    case 503:
      return ApiErrorCode.SERVICE_UNAVAILABLE;
    default:
      return ApiErrorCode.INTERNAL_ERROR;
  }
}
