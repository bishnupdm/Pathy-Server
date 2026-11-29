import { MiddlewareConsumer, Module, ValidationPipe } from "@nestjs/common";
import type { NestModule } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";

import { AllExceptionsFilter } from "./filters/all-exceptions.filter.js";
import { HealthModule } from "./health/health.module.js";
import { LoggingInterceptor } from "./interceptors/logging.interceptor.js";
import { ResponseInterceptor } from "./interceptors/response.interceptor.js";
import { RequestIdMiddleware } from "./middleware/request-id.middleware.js";

/**
 * Cross-cutting HTTP behaviour: correlation ids, request logging, payload
 * validation, the response envelope and the error envelope.
 *
 * These are registered through the `APP_*` tokens rather than
 * `app.useGlobal*()` so they participate in dependency injection — the
 * guards and interceptors added in Phases 3–5 will need injected services,
 * and mixing the two registration styles makes ordering hard to reason about.
 *
 * Interceptor order matters: `LoggingInterceptor` is listed first, so it is
 * outermost and measures the time the envelope work costs too.
 */
@Module({
  imports: [HealthModule],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    {
      provide: APP_PIPE,
      useFactory: () =>
        new ValidationPipe({
          // Strip properties without a decorator, then reject any request
          // that sent one. A client must never be able to smuggle an extra
          // field — `tenantId` above all — into a DTO and have it persist
          // (docs/MULTI_TENANCY.md §7).
          whitelist: true,
          forbidNonWhitelisted: true,
          transform: true,
          // Implicit conversion silently coerces "abc" to NaN and "0" to
          // false. Types are declared explicitly with @Type() instead.
          transformOptions: { enableImplicitConversion: false },
        }),
    },
  ],
})
export class CommonModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes("*splat");
  }
}
