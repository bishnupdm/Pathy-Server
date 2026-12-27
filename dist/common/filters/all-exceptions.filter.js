var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var AllExceptionsFilter_1;
import { Catch, HttpException, HttpStatus, Logger } from "@nestjs/common";
import { QueryFailedError } from "typeorm";
import { AlertsService } from "../alerts/alerts.service.js";
import { ErrorListService } from "../alerts/error-list.service.js";
import { ApiErrorCode, errorCodeForStatus } from "../http/api-error-code.js";
import { labIdOf, labLabelOf, stampLabId } from "../http/lab-id.js";
import { requestPath } from "../http/request-path.js";
import { requestIdOf } from "../middleware/request-id.middleware.js";
const SERVER_ERROR_STATUS = Number(HttpStatus.INTERNAL_SERVER_ERROR);
const UNAVAILABLE_STATUS = Number(HttpStatus.SERVICE_UNAVAILABLE);
let AllExceptionsFilter = AllExceptionsFilter_1 = class AllExceptionsFilter {
    alerts;
    errors;
    logger = new Logger(AllExceptionsFilter_1.name);
    constructor(alerts, errors) {
        this.alerts = alerts;
        this.errors = errors;
    }
    catch(exception, host) {
        const http = host.switchToHttp();
        const request = http.getRequest();
        const response = http.getResponse();
        const { status, code, message, details } = this.describe(exception);
        const requestId = requestIdOf(request);
        const path = requestPath(request);
        const body = {
            error: {
                code,
                message,
                ...(details ? { details } : {}),
                requestId,
                path,
                timestamp: new Date().toISOString(),
            },
        };
        stampLabId(request, response);
        const context = `${request.method} ${path} → ${String(status)} ` + `[${labLabelOf(request)}] [${requestId}]`;
        if (status >= SERVER_ERROR_STATUS) {
            this.logger.error(context, exception instanceof Error ? exception.stack : String(exception));
            if (status !== UNAVAILABLE_STATUS) {
                const route = request.route?.path ?? "unknown route";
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
        }
        else {
            this.logger.warn(`${context} ${code}`);
        }
        response.status(status).json(body);
    }
    describe(exception) {
        if (exception instanceof HttpException) {
            const status = exception.getStatus();
            const payload = exception.getResponse();
            if (typeof payload === "object" && payload !== null) {
                const record = payload;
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
    codeOf(value) {
        const codes = Object.values(ApiErrorCode);
        return typeof value === "string" && codes.includes(value) ? value : undefined;
    }
};
AllExceptionsFilter = AllExceptionsFilter_1 = __decorate([
    Catch(),
    __metadata("design:paramtypes", [AlertsService,
        ErrorListService])
], AllExceptionsFilter);
export { AllExceptionsFilter };
//# sourceMappingURL=all-exceptions.filter.js.map