import { randomUUID } from "node:crypto";

import { Injectable } from "@nestjs/common";
import type { NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";

export const REQUEST_ID_HEADER = "x-request-id";

/** Accept an upstream id only if it is safe to echo into logs and headers. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{8,128}$/;

declare module "express" {
  interface Request {
    requestId?: string;
  }
}

/**
 * Assigns every request a correlation id.
 *
 * The id ties a client-visible error body to the server-side log line for the
 * same request, which is how a support question about one failed action gets
 * answered. It is also what the offline client will quote when a synchronised
 * operation is rejected (docs/PRD.md §13).
 *
 * An id supplied by a proxy is reused so a trace survives the hop, but only
 * after validation — an unchecked header would be written verbatim into logs
 * and reflected to the caller.
 */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(request: Request, response: Response, next: NextFunction): void {
    const supplied = request.header(REQUEST_ID_HEADER);
    const requestId = supplied && SAFE_REQUEST_ID.test(supplied) ? supplied : randomUUID();

    request.requestId = requestId;
    response.setHeader(REQUEST_ID_HEADER, requestId);
    next();
  }
}

/** Reads the correlation id assigned by {@link RequestIdMiddleware}. */
export function requestIdOf(request: Partial<Request>): string {
  return request.requestId ?? "unknown";
}
