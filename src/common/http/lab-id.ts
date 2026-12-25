import type { Request, Response } from "express";

import type { TenantContext } from "../../tenant/types/tenant-context.js";

/**
 * Which laboratory a request was served for.
 *
 * `x-request-id` already ties a client-visible error to one server log line
 * (`request-id.middleware.ts`). It says nothing about **whose** request it
 * was, and in a multi-tenant system that is the first question a support
 * conversation asks: a laboratory reports that something is broken, and
 * before anything else somebody has to find their traffic in the log.
 *
 * So every request that resolved a tenancy is labelled with its laboratory's
 * code — `tenants.code`, which is globally unique (`uq_tenants_code`) and is
 * the identifier the laboratory itself sees on its own Lab account screen.
 * The pair `[LAB001] [<request id>]` is what a log search starts from.
 *
 * ## The code, never the tenant's UUID
 *
 * Both identify a tenant. The code is the one a person can read out over a
 * telephone, quote in a message and recognise in a log, and it is already on
 * screen in the rail and the user menu. The UUID appears in no support
 * conversation and would make the log line longer without making it more
 * answerable.
 *
 * ## It is derived, never supplied
 *
 * `request.tenantContext` is resolved from the authenticated session
 * (`JwtAuthGuard`), so a caller cannot label their traffic as another
 * laboratory's by sending a header. A request with no tenancy — an
 * unauthenticated call, a login, a public report link before its token is
 * resolved — has no laboratory, and that is reported as absent rather than
 * guessed.
 */
export const LAB_ID_HEADER = "x-lab-id";

/** The laboratory's code, or null for a request with no tenancy behind it. */
export function labIdOf(request: Partial<Request>): string | null {
  const context: TenantContext | undefined = request.tenantContext;
  if (!context) return null;

  // `systemContext` carries an empty code — the delivery worker and the
  // public report link both act in a tenant without a session. Neither is a
  // laboratory's own request, so neither is labelled as one.
  return context.tenantCode === "" ? null : context.tenantCode;
}

/** What a log line prints: the code, or a dash where there is none. */
export function labLabelOf(request: Partial<Request>): string {
  return labIdOf(request) ?? "-";
}

/**
 * Names the laboratory on the response as well as in the log.
 *
 * Read by the browser (CORS exposes it — `bootstrap.ts`), so a support
 * request carrying a screenshot of the network tab or a saved HAR already
 * says which laboratory it came from, without anybody having to ask.
 *
 * Guarded on `headersSent`: a handler holding `@Res()` — a PDF, a
 * letterhead, a file download — has already written its own response by the
 * time an interceptor sees it, and setting a header then throws.
 */
export function stampLabId(request: Partial<Request>, response: Response): void {
  const labId = labIdOf(request);
  if (labId !== null && !response.headersSent) response.setHeader(LAB_ID_HEADER, labId);
}
