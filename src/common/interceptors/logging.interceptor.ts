import { Injectable, Logger } from "@nestjs/common";
import type { CallHandler, ExecutionContext, NestInterceptor } from "@nestjs/common";
import type { Request, Response } from "express";
import type { Observable } from "rxjs";
import { tap } from "rxjs/operators";

import { requestPath } from "../http/request-path.js";
import { requestIdOf } from "../middleware/request-id.middleware.js";

/**
 * Logs one line per completed request: method, path, status, duration, id.
 *
 * Deliberately excluded: the query string, the request body and headers.
 * A patient search sends its terms as query parameters, so logging the full
 * URL would write patient-identifying data into application logs that are
 * not held to the same retention and access rules as the audit trail
 * (docs/PRD.md §19, §21). The audit log — with its own authorisation and
 * its own record of who saw what — is the place for that, and it arrives in
 * Phase 16.
 *
 * Failures are logged by `AllExceptionsFilter`, which has the error itself.
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger("Request");

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const startedAt = process.hrtime.bigint();

    return next.handle().pipe(
      tap({
        next: () => {
          const response = http.getResponse<Response>();
          this.log(request, response.statusCode, startedAt);
        },
        // The filter turns the error into a status code after this point, so
        // the status is not knowable here — it is logged there instead.
        error: () => undefined,
      }),
    );
  }

  private log(request: Request, status: number, startedAt: bigint): void {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    this.logger.log(
      `${request.method} ${requestPath(request)} ${String(status)} ${durationMs.toFixed(1)}ms ` +
        `[${requestIdOf(request)}]`,
    );
  }
}
