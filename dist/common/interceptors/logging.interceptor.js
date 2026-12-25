var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Injectable, Logger } from "@nestjs/common";
import { tap } from "rxjs/operators";
import { labLabelOf, stampLabId } from "../http/lab-id.js";
import { requestPath } from "../http/request-path.js";
import { requestIdOf } from "../middleware/request-id.middleware.js";
let LoggingInterceptor = class LoggingInterceptor {
    logger = new Logger("Request");
    intercept(context, next) {
        const http = context.switchToHttp();
        const request = http.getRequest();
        const startedAt = process.hrtime.bigint();
        return next.handle().pipe(tap({
            next: () => {
                const response = http.getResponse();
                stampLabId(request, response);
                this.log(request, response.statusCode, startedAt);
            },
            error: () => undefined,
        }));
    }
    log(request, status, startedAt) {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
        this.logger.log(`${request.method} ${requestPath(request)} ${String(status)} ${durationMs.toFixed(1)}ms ` +
            `[${labLabelOf(request)}] [${requestIdOf(request)}]`);
    }
};
LoggingInterceptor = __decorate([
    Injectable()
], LoggingInterceptor);
export { LoggingInterceptor };
//# sourceMappingURL=logging.interceptor.js.map