var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
export const REQUEST_ID_HEADER = "x-request-id";
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{8,128}$/;
let RequestIdMiddleware = class RequestIdMiddleware {
    use(request, response, next) {
        const supplied = request.header(REQUEST_ID_HEADER);
        const requestId = supplied && SAFE_REQUEST_ID.test(supplied) ? supplied : randomUUID();
        request.requestId = requestId;
        response.setHeader(REQUEST_ID_HEADER, requestId);
        next();
    }
};
RequestIdMiddleware = __decorate([
    Injectable()
], RequestIdMiddleware);
export { RequestIdMiddleware };
export function requestIdOf(request) {
    return request.requestId ?? "unknown";
}
//# sourceMappingURL=request-id.middleware.js.map