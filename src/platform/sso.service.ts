import { createHash, createPublicKey, randomBytes } from "node:crypto";
import type { JsonWebKey } from "node:crypto";

import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";

import { APP_CONFIG_KEY } from "../config/configuration.js";
import type { AppEnvironment } from "../config/configuration.js";

/** What the provider publishes about itself. */
interface Provider {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  token_endpoint_auth_methods_supported?: string[];
}

interface Identity {
  email?: unknown;
  email_verified?: unknown;
}

const PROVIDER_FOR_MS = 60 * 60_000;

/**
 * Signing operators in with the company's own accounts (docs/SAAS_PLAN.md §4.1).
 *
 * OpenID Connect, the code flow with PKCE. The provider says only **who** they
 * are: whether they are an operator, and what they may do, is this system's
 * own list. Two-step sign-in is the provider's to insist on.
 */
@Injectable()
export class SsoService {
  private readonly sso: AppEnvironment["platform"]["sso"];
  private known: { provider: Provider; until: number } | null = null;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.sso = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).platform.sso;
  }

  get enabled(): boolean {
    return this.sso !== null;
  }

  /** Where to send the browser, and what it must bring back. */
  async start(): Promise<{ url: string; keep: string }> {
    const sso = this.settings();
    const provider = await this.provider();
    const [state, nonce, verifier] = [secret(), secret(), secret()];
    const url = new URL(provider.authorization_endpoint);
    for (const [name, value] of Object.entries({
      response_type: "code",
      client_id: sso.clientId,
      redirect_uri: sso.callbackUrl,
      scope: "openid email",
      state,
      nonce,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    })) {
      url.searchParams.set(name, value);
    }
    return { url: url.toString(), keep: [state, nonce, verifier].join(".") };
  }

  /** The verified email address behind a callback. Throws on anything else. */
  async finish(code: string, state: string, kept: string): Promise<string> {
    const sso = this.settings();
    const [expected, nonce, verifier] = kept.split(".");
    if (!expected || !nonce || !verifier || state !== expected) throw new Error("state differs");

    const provider = await this.provider();
    // Some providers take the secret in a header and some only in the body.
    const inHeader =
      provider.token_endpoint_auth_methods_supported?.includes("client_secret_basic") ?? true;
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: sso.callbackUrl,
      code_verifier: verifier,
      client_id: sso.clientId,
      ...(inHeader ? {} : { client_secret: sso.clientSecret }),
    });
    const pair = [sso.clientId, sso.clientSecret].map(encodeURIComponent).join(":");
    const answer = await read<{ id_token?: string }>(provider.token_endpoint, {
      method: "POST",
      body,
      headers: inHeader
        ? { Authorization: `Basic ${Buffer.from(pair).toString("base64")}` }
        : undefined,
    });
    if (!answer.id_token) throw new Error("no id_token");

    const identity = await this.jwt.verifyAsync<Identity>(answer.id_token, {
      publicKey: await this.keyFor(provider, answer.id_token),
      algorithms: ["RS256", "PS256", "ES256"],
      issuer: provider.issuer,
      audience: sso.clientId,
      nonce,
      clockTolerance: 60,
    });
    // An address anybody could have typed into their profile proves nothing.
    if (identity.email_verified !== true || typeof identity.email !== "string") {
      throw new Error("the email address is not verified");
    }
    return identity.email.trim().toLowerCase();
  }

  private settings() {
    if (this.sso === null) throw new Error("Single sign-on is not set up.");
    return this.sso;
  }

  private async provider(): Promise<Provider> {
    if (this.known !== null && this.known.until > Date.now()) return this.known.provider;
    const { issuer } = this.settings();
    const provider = await read<Provider>(
      `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`,
    );
    if (provider.issuer !== issuer) throw new Error("the provider gives another issuer");
    this.known = { provider, until: Date.now() + PROVIDER_FOR_MS };
    return provider;
  }

  private async keyFor(provider: Provider, token: string): Promise<string> {
    const header = this.jwt.decode<{ header?: { kid?: string } } | null>(token, {
      complete: true,
    })?.header;
    const { keys } = await read<{ keys: (JsonWebKey & { kid?: string; use?: string })[] }>(
      provider.jwks_uri,
    );
    const signing = keys.filter((key) => key.use !== "enc");
    const found = header?.kid ? signing.find((key) => key.kid === header.kid) : signing[0];
    if (!found) throw new Error("no such signing key");
    return createPublicKey({ key: found, format: "jwk" }).export({
      type: "spki",
      format: "pem",
    }) as string;
  }
}

const secret = (): string => randomBytes(32).toString("base64url");

async function read<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${String(response.status)}`);
  return (await response.json()) as T;
}
