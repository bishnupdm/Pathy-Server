export const ApiErrorCode = {
    VALIDATION_FAILED: "VALIDATION_FAILED",
    UNAUTHENTICATED: "UNAUTHENTICATED",
    CODE_REQUIRED: "CODE_REQUIRED",
    FORBIDDEN: "FORBIDDEN",
    NOT_FOUND: "NOT_FOUND",
    CONFLICT: "CONFLICT",
    RATE_LIMITED: "RATE_LIMITED",
    INTERNAL_ERROR: "INTERNAL_ERROR",
    SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
    FEATURE_NOT_ENABLED: "FEATURE_NOT_ENABLED",
};
export function errorCodeForStatus(status) {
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
//# sourceMappingURL=api-error-code.js.map