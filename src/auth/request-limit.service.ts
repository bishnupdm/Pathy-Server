import { HttpException, HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";

const TIDY_EVERY_MS = 60 * 60_000;

/**
 * How many requests one person may make in a minute (docs/API.md §7.1).
 *
 * Counted in the database, so every copy of the server shares one count. Once
 * somebody is over, this process remembers it and refuses them without asking
 * again: a flood of requests must not become a flood of writes.
 *
 * **It is never why work stops.** When counting fails the request goes through.
 */
@Injectable()
export class RequestLimitService {
  private readonly logger = new Logger(RequestLimitService.name);
  private readonly limit: number;
  private readonly countAddresses: boolean;
  private readonly over = new Map<string, number>();
  private tidyAt = 0;
  private complainAt = 0;

  constructor(
    private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    const { safety } = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY);
    this.limit = safety.requestsPerMinute;
    this.countAddresses = safety.trustProxyHops > 0;
  }

  /** Seconds to wait, or null when there is room. Never rejects. */
  person(userId: string, cost: number): Promise<number | null> {
    return this.count(`user:${userId}`, cost);
  }

  /**
   * Somebody not signed in. Counted by address only where the address is known
   * to be theirs, as in `SignInThrottleService`.
   */
  visitor(address: string | undefined, cost: number): Promise<number | null> {
    if (!this.countAddresses || address === undefined) return Promise.resolve(null);
    return this.count(`ip:${networkOf(address)}`, cost);
  }

  private async count(key: string, cost: number): Promise<number | null> {
    if (this.limit === 0) return null;

    const now = Date.now();
    const until = this.over.get(key) ?? 0;
    if (until > now) return secondsBetween(now, until);

    try {
      const rows = await this.dataSource.query<{ count: number; seconds: number }[]>(
        `INSERT INTO "request_counts" AS c ("key", "count", "window_ends_at")
         VALUES ($1, $2, now() + interval '1 minute')
         ON CONFLICT ("key") DO UPDATE SET
           "count" = CASE WHEN c."window_ends_at" <= now() THEN excluded."count"
                          ELSE c."count" + excluded."count" END,
           "window_ends_at" = CASE WHEN c."window_ends_at" <= now()
                                   THEN excluded."window_ends_at" ELSE c."window_ends_at" END
         RETURNING "count", greatest(1, ceil(extract(epoch FROM "window_ends_at" - now())))::int
                              AS "seconds"`,
        [key, cost],
      );
      this.tidy(now);

      const row = rows[0];
      if (row === undefined || row.count <= this.limit) return null;
      this.over.set(key, now + row.seconds * 1000);
      return row.seconds;
    } catch (error) {
      if (now >= this.complainAt) {
        this.complainAt = now + 60_000;
        this.logger.warn(
          `Requests are not being counted: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return null;
    }
  }

  /** Once an hour, from whichever request comes first. */
  private tidy(now: number): void {
    if (now < this.tidyAt) return;
    this.tidyAt = now + TIDY_EVERY_MS;
    for (const [key, until] of this.over) if (until <= now) this.over.delete(key);
    void this.dataSource
      .query(`DELETE FROM "request_counts" WHERE "window_ends_at" < now() - interval '1 hour'`)
      .catch(() => undefined);
  }
}

const secondsBetween = (from: number, to: number): number =>
  Math.max(1, Math.ceil((to - from) / 1000));

/** One home or office is given a whole IPv6 /64, so that is what is counted. */
export function networkOf(address: string): string {
  const v4 = /(?:^|:)(\d+(?:\.\d+){3})$/.exec(address)?.[1];
  if (v4 !== undefined) return v4;
  const [head = "", tail] = address.split("::");
  const left = head.split(":").filter(Boolean);
  const right = (tail ?? "").split(":").filter(Boolean);
  const gap = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(Math.max(0, gap)).fill("0"), ...right].slice(0, 4).join(":");
}

export function tooManyRequests(seconds: number): HttpException {
  return new HttpException(
    {
      code: ApiErrorCode.RATE_LIMITED,
      message: `Too many requests. Try again in ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}.`,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
