import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { ExceptionFilter } from "@nestjs/common";
import type { Request, Response } from "express";
import { QueryFailedError } from "typeorm";

import { AlertsService } from "../alerts/alerts.service.js";
import { ErrorListService } from "../alerts/error-list.service.js";
import { ApiErrorCode, errorCodeForStatus } from "../http/api-error-code.js";
import type { ApiErrorBody } from "../http/api-response.js";
import { labIdOf, labLabelOf, stampLabId } from "../http/lab-id.js";
import { requestPath } from "../http/request-path.js";
import { requestIdOf } from "../middleware/request-id.middleware.js";

/**
 * Converts every thrown value into the documented error envelope.
 *
 * Two rules govern what reaches the client:
 *
 * 1. A 5xx body never describes the failure. Stack traces, SQL and driver
 *    messages are logged server-side and replaced with a generic message —
 *    a database error quoting a failing statement is a disclosure risk, and
 *    from Phase 2 those statements carry patient data.
 * 2. A 4xx body describes only what the caller got wrong, so the caller can
 *    fix it.
 *
 * The `requestId` in the body is the join key to the server log line, and
 * the log line additionally names the laboratory the request was served for
 * — a failure reported by a laboratory is found by that code
 * (`common/http/lab-id.ts`). The **body** carries no laboratory: the caller
 * already knows which one they are signed in to, and the envelope's shape is
 * documented (docs/API.md §4).
 */
/** `getStatus()` returns a plain number, so compare against one. */
const SERVER_ERROR_STATUS = Number(HttpStatus.INTERNAL_SERVER_ERROR);
const UNAVAILABLE_STATUS = Number(HttpStatus.SERVICE_UNAVAILABLE);

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(
    private readonly alerts: AlertsService,
    private readonly errors: ErrorListService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const { status, code, message, details } = this.describe(exception);
    const requestId = requestIdOf(request);
    const path = requestPath(request);

    const body: ApiErrorBody = {
      error: {
        code,
        message,
        ...(details ? { details } : {}),
        requestId,
        path,
        timestamp: new Date().toISOString(),
      },
    };

    // Server faults carry the original error — that log line is the only
    // remaining record of what actually happened.
    stampLabId(request, response);

    const context =
      `${request.method} ${path} → ${String(status)} ` + `[${labLabelOf(request)}] [${requestId}]`;
    if (status >= SERVER_ERROR_STATUS) {
      this.logger.error(context, exception instanceof Error ? exception.stack : String(exception));
      // 503 is a missing dependency somebody already knows about.
      if (status !== UNAVAILABLE_STATUS) {
        const route = (request.route as { path?: string } | undefined)?.path ?? "unknown route";
        this.alerts.raise(`${request.method} ${route}`, [
          `A request failed with status ${String(status)}.`,
          `Request: ${request.method} ${route}`,
          `Lab ID: ${labLabelOf(request)}`,
          `Request id: ${requestId}`,
        ]);
        this.errors.record({
          where: `${request.method} ${route}`,
          error: exception,
          labId: labIdOf(request),
          requestId,
        });
      }
    } else {
      this.logger.warn(`${context} ${code}`);
    }

    response.status(status).json(body);
  }

  private describe(exception: unknown): {
    status: number;
    code: ApiErrorCode;
    message: string;
    details?: readonly string[];
  } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();

      // ValidationPipe reports field failures as a string[] in `message`.
      if (typeof payload === "object" && payload !== null) {
        const record = payload as Record<string, unknown>;
        const raw = record.message;
        const details = Array.isArray(raw) ? raw.map(String) : undefined;

        return {
          status,
          code: this.codeOf(record.code) ?? errorCodeForStatus(status),
          message: details
            ? "Request validation failed"
            : typeof raw === "string"
              ? raw
              : exception.message,
          ...(details ? { details } : {}),
        };
      }

      return {
        status,
        code: errorCodeForStatus(status),
        message: typeof payload === "string" ? payload : exception.message,
      };
    }

    // A failed query reaches the client as a generic 500: its message can
    // quote the statement and its parameters.
    if (exception instanceof QueryFailedError) {
      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        code: ApiErrorCode.INTERNAL_ERROR,
        message: "An unexpected error occurred.",
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ApiErrorCode.INTERNAL_ERROR,
      message: "An unexpected error occurred.",
    };
  }

  /** Honours an explicit `code` set by a thrower, ignoring anything else. */
  private codeOf(value: unknown): ApiErrorCode | undefined {
    const codes: readonly string[] = Object.values(ApiErrorCode);
    return typeof value === "string" && codes.includes(value) ? (value as ApiErrorCode) : undefined;
  }
}
