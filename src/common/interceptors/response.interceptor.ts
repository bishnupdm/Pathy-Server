import { Injectable } from "@nestjs/common";
import type { CallHandler, ExecutionContext, NestInterceptor } from "@nestjs/common";
import type { Observable } from "rxjs";
import { map } from "rxjs/operators";

import { ApiPayload } from "../http/api-response.js";
import type { ApiSuccessBody } from "../http/api-response.js";

/**
 * Wraps every successful response in the `{ data, meta? }` envelope.
 *
 * Handlers return plain values. A handler that needs to attach pagination or
 * a synchronisation cursor returns `withMeta(value, meta)` instead — see
 * `common/http/api-response.ts`.
 *
 * Errors bypass this interceptor entirely; `AllExceptionsFilter` owns the
 * failure shape.
 */
@Injectable()
export class ResponseInterceptor<T> implements NestInterceptor<T, ApiSuccessBody<T>> {
  intercept(_context: ExecutionContext, next: CallHandler<T>): Observable<ApiSuccessBody<T>> {
    return next
      .handle()
      .pipe(
        map((value) =>
          value instanceof ApiPayload
            ? { data: value.data as T, ...(value.meta ? { meta: value.meta } : {}) }
            : { data: value },
        ),
      );
  }
}
