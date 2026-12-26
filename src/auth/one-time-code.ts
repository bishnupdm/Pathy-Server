import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Authenticator-app codes (RFC 6238: SHA-1, six digits, thirty seconds — what
 * every such app assumes) and the recovery codes behind them.
 */
const STEP_SECONDS = 30;
const DIGITS = 6;
/** One step either side, for a phone whose clock is a little out. */
const DRIFT = 1;
const RECOVERY_CODES = 8;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function newSecret(): Buffer {
  return randomBytes(20);
}

export function base32(bytes: Buffer): string {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? [])
    .map((group) => BASE32[Number.parseInt(group.padEnd(5, "0"), 2)])
    .join("");
}

export function codeAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", secret).update(counter).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const number = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, "0");
}

export const stepAt = (now: number = Date.now()): number => Math.floor(now / 1000 / STEP_SECONDS);

/** The step a code belongs to, or null. The caller refuses one already used. */
export function matchingStep(
  secret: Buffer,
  code: string,
  now: number = Date.now(),
): number | null {
  const current = stepAt(now);
  let found: number | null = null;
  // Every candidate is compared, so the time taken says nothing.
  for (let step = current - DRIFT; step <= current + DRIFT; step += 1) {
    if (timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) found = step;
  }
  return found;
}

export function setupUri(secret: Buffer, issuer: string, account: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${base32(secret)}&issuer=${encodeURIComponent(issuer)}`;
}

/** Eighty bits each, so an unsalted digest is enough to keep. */
export function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODES }, () =>
    (base32(randomBytes(10)).toLowerCase().match(/.{4}/g) ?? []).join("-"),
  );
}

export function recoveryHash(code: string): string {
  const plain = code.toLowerCase().replace(/[^a-z2-7]/g, "");
  return createHash("sha256").update(plain).digest("hex");
}

/**
 * The secret has to be read back to check a code, so it is encrypted rather
 * than hashed, under a key derived from `JWT_SECRET`. A copy of the database
 * alone therefore signs nobody in.
 */
export function seal(secret: Buffer, serverSecret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(serverSecret), iv);
  const body = Buffer.concat([cipher.update(secret), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
}

/** Null when it was sealed under a different key: `JWT_SECRET` was changed. */
export function unseal(sealed: string, serverSecret: string): Buffer | null {
  try {
    const [iv, tag, body] = sealed.split(".").map((part) => Buffer.from(part, "base64url"));
    if (!iv || !tag || !body) return null;
    const decipher = createDecipheriv("aes-256-gcm", keyFrom(serverSecret), iv, {
      authTagLength: 16,
    });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    return null;
  }
}

const keyFrom = (serverSecret: string): Buffer =>
  Buffer.from(hkdfSync("sha256", serverSecret, "", "labman two-step sign-in", 32));
