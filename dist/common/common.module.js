var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Module, ValidationPipe } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
import { AllExceptionsFilter } from "./filters/all-exceptions.filter.js";
import { HealthModule } from "./health/health.module.js";
import { LoggingInterceptor } from "./interceptors/logging.interceptor.js";
import { ResponseInterceptor } from "./interceptors/response.interceptor.js";
import { RequestIdMiddleware } from "./middleware/request-id.middleware.js";
let CommonModule = class CommonModule {
    configure(consumer) {
        consumer.apply(RequestIdMiddleware).forRoutes("*splat");
    }
};
CommonModule = __decorate([
    Module({
        imports: [HealthModule],
        providers: [
            { provide: APP_FILTER, useClass: AllExceptionsFilter },
            { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
            { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
            {
                provide: APP_PIPE,
                useFactory: () => new ValidationPipe({
                    whitelist: true,
                    forbidNonWhitelisted: true,
                    transform: true,
                    transformOptions: { enableImplicitConversion: false },
                }),
            },
        ],
    })
], CommonModule);
export { CommonModule };
//# sourceMappingURL=common.module.js.map