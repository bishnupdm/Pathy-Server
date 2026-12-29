import { Injectable } from "@nestjs/common";
import type { CallHandler, ExecutionContext, NestInterceptor } from "@nestjs/common";
import type { Request } from "express";
import { from, of } from "rxjs";
import type { Observable } from "rxjs";
import { mergeMap } from "rxjs/operators";

import { ApiPayload } from "../common/http/api-response.js";
import { requestIdOf } from "../common/middleware/request-id.middleware.js";
import { fieldChanges, redact } from "./audit-changes.js";
import { AUDIT_TARGETS, describeRoute } from "./audit-targets.js";
import { AuditService } from "./audit.service.js";

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const NOT_DONE_BY_SOMEBODY = new Set(["auth", "crashes"]);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Records every successful write (docs/UI_IMPLEMENTATION_PLAN.md §BA.1).
 *
 * One place rather than a call in each service, so a route added next year is
 * logged without anybody remembering to. The record is read before and after
 * the handler runs, which is what lets an entry say what a value used to be.
 *
 * `/auth` is left out: those routes act on a login, not on a laboratory, and
 * `AuthService` records them itself. So is a browser saying that a screen stopped
 * working, which nobody did.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(execution: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = execution.switchToHttp().getRequest<Request>();
    const context = request.tenantContext;
    if (!context || !WRITES.has(request.method)) return next.handle();

    const pattern = (request.route as { path?: unknown } | undefined)?.path;
    const route =
      typeof pattern === "string" ? describeRoute(request.method, pattern) : /* unmatched */ null;
    if (!route || NOT_DONE_BY_SOMEBODY.has(route.entity)) return next.handle();

    const target = AUDIT_TARGETS[route.entity];
    const param = route.idParam === null ? undefined : request.params[route.idParam];
    const named = typeof param === "string" ? param : null;
    const id = named !== null && UUID.test(named) ? named : null;
    const read = (recordId: string | null) =>
      target && recordId ? this.audit.snapshot(context, target, recordId) : Promise.resolve(null);

    // Taken now: a handler is free to change what it was given.
    const sent = redact(request.body);

    return from(read(id)).pipe(
      mergeMap((before) =>
        next.handle().pipe(
          mergeMap((value: unknown) => {
            // A catalogue import that was refused wrote nothing.
            if (route.action === "import" && fieldOf(value, "applied") !== true) return of(value);

            const recordId = id ?? idOf(value);
            return from(
              read(recordId).then(async (after) => {
                const known = after ?? before;
                const fields = fieldChanges(before?.row ?? null, after?.row ?? null);
                await this.audit.record(context, {
                  actorName: request.user?.name ?? "Unknown",
                  branchId: known?.branchId ?? null,
                  entity: route.entity,
                  entityId: recordId,
                  entityLabel: known?.label ?? (id === null ? named : null),
                  action: route.action,
                  changes:
                    fields.length === 0 && isEmpty(sent) ? null : { fields, sent: sent ?? null },
                  requestId: requestIdOf(request),
                  ipAddress: request.ip ?? null,
                  userAgent: request.header("user-agent") ?? null,
                });
                return value;
              }),
            );
          }),
        ),
      ),
    );
  }
}

function fieldOf(value: unknown, key: string): unknown {
  const data = value instanceof ApiPayload ? (value.data as unknown) : value;
  return typeof data === "object" && data !== null
    ? (data as Record<string, unknown>)[key]
    : undefined;
}

/** The id of what was just created, wherever the response carries it. */
function idOf(value: unknown): string | null {
  const nested = fieldOf(value, "member");
  const found =
    fieldOf(value, "id") ?? fieldOf(value, "membershipId") ?? fieldOf(nested, "membershipId");
  return typeof found === "string" && UUID.test(found) ? found : null;
}

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "object" && Object.keys(value).length === 0)
  );
}
