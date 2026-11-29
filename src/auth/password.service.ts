import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { ScryptOptions } from "node:crypto";

import { Injectable } from "@nestjs/common";

/**
 * Promise wrapper around the async scrypt.
 *
 * Hand-written rather than `promisify`, whose types drop the options
 * overload — and the options are exactly what carries the cost parameters.
 * Async, not `scryptSync`: a ~300ms synchronous hash would block the event
 * loop for every other in-flight request.
 */
function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

/**
 * Cost parameters (OWASP Password Storage Cheat Sheet).
 *
 * `N=2^16, r=8, p=2` is one of OWASP's sanctioned configurations. It does the
 * same work as their headline `N=2^17, r=8, p=1` — both measure ~305ms here —
 * but peaks at 64MB rather than 128MB per hash. That matters at a shift
 * change, when a dozen staff log in within the same few seconds.
 *
 * Raising these later does not invalidate existing hashes: every stored hash
 * records the parameters it was made with, and `needsRehash` reports when a
 * password should be re-hashed on next successful login.
 */
const SCRYPT_PARAMS = { N: 65536, r: 8, p: 2 } as const;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

/** scrypt needs 128·N·r bytes; give it headroom rather than tuning to the edge. */
const MAX_MEMORY = 256 * SCRYPT_PARAMS.N * SCRYPT_PARAMS.r;

/**
 * Password hashing.
 *
 * Uses Node's built-in scrypt, so nothing is added to the dependency tree for
 * the one operation that guards every account in the system.
 *
 * Hashes are stored in a self-describing PHC-style string:
 *
 *   $scrypt$N=65536,r=8,p=2$<salt>$<hash>
 *
 * Because the parameters travel with the hash, the cost can be raised — or
 * the algorithm replaced — without a flag-day migration of the users table.
 */
@Injectable()
export class PasswordService {
  /**
   * A hash of an unguessable value, computed once and verified against when
   * no user matched. Held as the promise so concurrent first-logins share
   * one computation.
   */
  private dummyHash?: Promise<string>;

  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_LENGTH);
    const derived = await this.derive(password, salt, SCRYPT_PARAMS);
    const { N, r, p } = SCRYPT_PARAMS;

    return `$scrypt$N=${String(N)},r=${String(r)},p=${String(p)}$${salt.toString(
      "base64url",
    )}$${derived.toString("base64url")}`;
  }

  /**
   * Constant-time verification.
   *
   * Returns false rather than throwing on a malformed stored hash: a corrupt
   * row must fail the login, not the request pipeline.
   */
  async verify(password: string, storedHash: string): Promise<boolean> {
    const parsed = this.parse(storedHash);
    if (!parsed) return false;

    const derived = await this.derive(password, parsed.salt, parsed.params);
    if (derived.length !== parsed.hash.length) return false;

    return timingSafeEqual(derived, parsed.hash);
  }

  /** True when `storedHash` was made with weaker parameters than current policy. */
  needsRehash(storedHash: string): boolean {
    const parsed = this.parse(storedHash);
    if (!parsed) return true;

    const { N, r, p } = parsed.params;
    return N < SCRYPT_PARAMS.N || r < SCRYPT_PARAMS.r || p < SCRYPT_PARAMS.p;
  }

  /**
   * Verification against a throwaway hash, for when no user matched.
   *
   * Without it, a login for an unknown address would return in microseconds
   * while a login for a known one took ~300ms, turning response time into an
   * account-enumeration oracle (docs/PRD.md §21).
   *
   * It runs the real `verify` against a real stored-format hash rather than a
   * bare derivation, so the two paths execute the same parse, the same
   * derivation and the same constant-time comparison. Approximating the cost
   * instead leaves a measurable residue for an attacker to average out.
   */
  async burnTime(password: string): Promise<void> {
    this.dummyHash ??= this.hash(randomBytes(32).toString("base64url"));
    await this.verify(password, await this.dummyHash);
  }

  private async derive(
    password: string,
    salt: Buffer,
    params: { N: number; r: number; p: number },
  ): Promise<Buffer> {
    // Normalised so the same password typed on different platforms — where
    // an accented character may be composed differently — hashes identically.
    const normalised = password.normalize("NFKC");
    const maxmem = Math.max(MAX_MEMORY, 256 * params.N * params.r);

    return scryptAsync(normalised, salt, KEY_LENGTH, { ...params, maxmem });
  }

  private parse(
    storedHash: string,
  ): { params: { N: number; r: number; p: number }; salt: Buffer; hash: Buffer } | null {
    const match = /^\$scrypt\$N=(\d+),r=(\d+),p=(\d+)\$([\w-]+)\$([\w-]+)$/.exec(storedHash);
    if (!match) return null;

    const [, rawN, rawR, rawP, rawSalt, rawHash] = match;
    const N = Number(rawN);
    const r = Number(rawR);
    const p = Number(rawP);

    // Guard against a tampered row demanding an absurd amount of memory.
    if (!N || !r || !p || N > 2 ** 22 || r > 32 || p > 16) return null;

    return {
      params: { N, r, p },
      salt: Buffer.from(rawSalt ?? "", "base64url"),
      hash: Buffer.from(rawHash ?? "", "base64url"),
    };
  }
}
