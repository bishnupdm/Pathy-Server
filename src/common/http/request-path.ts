import type { Request } from "express";

/**
 * The full request path as the client sent it, without the query string.
 *
 * `request.path` is relative to the router's mount point, so under the `api`
 * global prefix it reports `/v1/patients` for a request to
 * `/api/v1/patients` — a misleading value to hand back in an error body.
 * `originalUrl` keeps the prefix.
 *
 * The query string is dropped rather than truncated: patient search terms
 * travel as query parameters and must not reach application logs or error
 * bodies (docs/PRD.md §21).
 */
export function requestPath(request: Request): string {
  const [path] = request.originalUrl.split("?");
  return path ?? request.path;
}
