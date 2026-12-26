import { createHash } from "node:crypto";

import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";

const WINDOW_MINUTES = 15;
export const ATTEMPTS_PER_ACCOUNT = 5;
/** A whole laboratory can share one address, so this is far looser. */
const ATTEMPTS_PER_ADDRESS = 50;

export interface Attempt {
  /** True on the one attempt that ran out, so it is logged once. */
  readonly justLocked: boolean;
  readonly allowed: boolean;
  readonly minutesLeft: number;
}

/**
 * How many times a password may be guessed (docs/API.md §9.1).
 *
 * An attempt is counted **before** the password is checked and forgiven after
 * a success. Counting failures afterwards would let a hundred guesses sent at
 * once all pass a check that none of them had yet moved.
 *
 * An address nobody holds is counted like any other, so being locked out says
 * nothing about whether the account exists.
 */
@Injectable()
export class SignInThrottleService {
  private readonly countAddresses: boolean;

  constructor(
    private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    this.countAddresses =
      config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).safety.trustProxyHops > 0;
  }

  async signIn(email: string, ipAddress: string | null): Promise<Attempt> {
    if (this.countAddresses && ipAddress !== null) {
      const address = await this.attempt(`ip:${ipAddress}`, ATTEMPTS_PER_ADDRESS);
      if (!address.allowed) return { ...address, justLocked: false };
    }
    return this.attempt(emailKey(email), ATTEMPTS_PER_ACCOUNT);
  }

  /** The password was right and a code is still owed: not a wrong guess. */
  async forgiveOne(email: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE "sign_in_throttles" SET "failures" = greatest("failures" - 1, 0) WHERE "key" = $1`,
      [emailKey(email)],
    );
  }

  async clear(email: string): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM "sign_in_throttles"
        WHERE "key" = $1 OR "window_ends_at" < now() - interval '1 day'`,
      [emailKey(email)],
    );
  }

  /** Any other guess worth limiting, by a key the caller names. */
  async attempt(key: string, limit = ATTEMPTS_PER_ACCOUNT): Promise<Attempt> {
    const rows = await this.dataSource.query<{ failures: number; seconds: string }[]>(
      `INSERT INTO "sign_in_throttles" AS t ("key", "failures", "window_ends_at")
       VALUES ($1, 1, now() + make_interval(mins => $2))
       ON CONFLICT ("key") DO UPDATE SET
         "failures" = CASE WHEN t."window_ends_at" < now() THEN 1 ELSE t."failures" + 1 END,
         "window_ends_at" = CASE WHEN t."window_ends_at" < now()
                                 THEN excluded."window_ends_at" ELSE t."window_ends_at" END
       RETURNING "failures", extract(epoch FROM "window_ends_at" - now()) AS "seconds"`,
      [key, WINDOW_MINUTES],
    );
    const { failures, seconds } = rows[0] ?? { failures: limit + 1, seconds: "900" };

    return {
      allowed: failures <= limit,
      justLocked: failures === limit + 1,
      minutesLeft: Math.max(1, Math.ceil(Number(seconds) / 60)),
    };
  }

  async forget(key: string): Promise<void> {
    await this.dataSource.query(`DELETE FROM "sign_in_throttles" WHERE "key" = $1`, [key]);
  }
}

const emailKey = (email: string): string =>
  `email:${createHash("sha256").update(email).digest("hex")}`;

export function tooManyAttempts(minutes: number): HttpException {
  return new HttpException(
    {
      code: ApiErrorCode.RATE_LIMITED,
      message: `Too many attempts. Try again in ${String(minutes)} ${minutes === 1 ? "minute" : "minutes"}.`,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
