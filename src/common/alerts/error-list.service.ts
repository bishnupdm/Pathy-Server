import { createHash } from "node:crypto";

import { Injectable, Logger } from "@nestjs/common";
import { DataSource, QueryFailedError } from "typeorm";

interface Happened {
  /** The route, or the name of the job: never a real path, which carries ids. */
  readonly where: string;
  readonly labId?: string | null;
  readonly requestId?: string | null;
}

export interface Failure extends Happened {
  readonly error: unknown;
}

/** One in somebody's browser, which has said the same two things about it. */
export interface Crash extends Happened {
  readonly kind: string;
  readonly place: string;
}

/**
 * What broke, kept for the operator (docs/API.md §25.6).
 *
 * One row for the same failure in the same laboratory, counted. It names the
 * kind of error and the line it came from and **never what it said**: an error
 * can quote a patient's name, and operators may not read a laboratory's
 * records. The full text is in the server log under the request id.
 */
@Injectable()
export class ErrorListService {
  private readonly logger = new Logger(ErrorListService.name);

  constructor(private readonly dataSource: DataSource) {}

  record({ error, ...happened }: Failure): void {
    this.list({ ...happened, kind: kindOf(error), place: placeOf(error) });
  }

  /** Never throws, and nothing waits for it. */
  list({ where, kind, place, labId, requestId }: Crash): void {
    const fingerprint = createHash("sha256").update(`${where}\n${kind}\n${place}`).digest("hex");

    void this.dataSource
      .query(
        `INSERT INTO "server_errors" AS e
           ("fingerprint", "lab_id", "happened_in", "kind", "place", "last_request_id")
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT ("fingerprint", "lab_id") DO UPDATE SET
           "times" = CASE WHEN e."resolved_at" IS NULL THEN e."times" + 1 ELSE 1 END,
           "first_at" = CASE WHEN e."resolved_at" IS NULL THEN e."first_at" ELSE now() END,
           "last_at" = now(),
           "last_request_id" = excluded."last_request_id",
           "resolved_at" = NULL`,
        [
          fingerprint,
          labId ?? "",
          where.slice(0, 300),
          kind,
          place,
          requestId?.slice(0, 100) ?? null,
        ],
      )
      .catch((failed: unknown) => {
        this.logger.warn(
          `A failure could not be listed: ${failed instanceof Error ? failed.message : String(failed)}`,
        );
      });
  }
}

function kindOf(error: unknown): string {
  if (!(error instanceof Error)) return "Unknown";
  // The five-character code says what kind of refusal it was and quotes nothing.
  const code =
    error instanceof QueryFailedError
      ? (error.driverError as { code?: unknown } | undefined)?.code
      : undefined;
  return `${error.constructor.name}${typeof code === "string" ? ` ${code}` : ""}`.slice(0, 120);
}

/** The first line of the stack that is this application's own. */
function placeOf(error: unknown): string {
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  for (const line of stack.split("\n")) {
    if (line.includes("node_modules")) continue;
    const found = /[/\\](?:src|dist)[/\\]([\w./\\-]+\.[jt]s):(\d+)/.exec(line);
    if (found) return `${found[1] ?? ""}:${found[2] ?? ""}`.slice(0, 300);
  }
  return "";
}
