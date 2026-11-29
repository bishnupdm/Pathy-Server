import { createHash, randomBytes } from "node:crypto";

import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";

/**
 * Access-token claims.
 *
 * `sub` and `sid` only. No tenant, no roles, no permissions — see
 * `types/authenticated-user.ts` for why.
 */
export interface AccessTokenClaims {
  /** User id. */
  sub: string;
  /** Session id, so a token can be tied back to a revocable session. */
  sid: string;
  email: string;
}

export interface IssuedAccessToken {
  readonly token: string;
  /** Seconds until expiry — what the client uses to schedule a refresh. */
  readonly expiresIn: number;
  /** Absolute expiry, which the offline shell needs for its grace policy. */
  readonly expiresAt: Date;
}

@Injectable()
export class TokenService {
  private readonly auth: AppEnvironment["auth"];

  constructor(
    private readonly jwtService: JwtService,
    configService: ConfigService,
  ) {
    this.auth = configService.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).auth;
  }

  async issueAccessToken(claims: AccessTokenClaims): Promise<IssuedAccessToken> {
    const expiresIn = this.auth.accessTokenTtlSeconds;

    return {
      token: await this.jwtService.signAsync(claims, { expiresIn }),
      expiresIn,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    };
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    try {
      return await this.jwtService.verifyAsync<AccessTokenClaims>(token);
    } catch {
      // Expired, malformed and wrongly-signed all collapse to one answer:
      // telling a caller *why* a token failed helps only an attacker.
      throw new UnauthorizedException({
        code: ApiErrorCode.UNAUTHENTICATED,
        message: "Invalid or expired access token.",
      });
    }
  }

  /**
   * A new refresh token: 256 bits of randomness, plus the digest to store.
   *
   * The plaintext is returned to the caller once and never persisted.
   */
  createRefreshToken(): { token: string; tokenHash: string; expiresAt: Date } {
    const token = randomBytes(32).toString("base64url");

    return {
      token,
      tokenHash: this.hashRefreshToken(token),
      expiresAt: new Date(Date.now() + this.auth.refreshTokenTtlDays * 86_400_000),
    };
  }

  /** Unsalted SHA-256 — see the note on `Session.tokenHash`. */
  hashRefreshToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }
}
