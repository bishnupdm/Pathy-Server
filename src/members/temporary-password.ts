import { randomBytes } from "node:crypto";

/**
 * The alphabet a password is generated from.
 *
 * Deliberately missing `0`, `O`, `o`, `1`, `l` and `I`: an administrator
 * invites somebody and then reads this out, or writes it on paper. A
 * character pair nobody can distinguish spoken aloud turns a working
 * credential into a support call, and the entropy given up by dropping six
 * symbols is recovered by one extra character.
 */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

/** Four groups of four, hyphenated — a shape people can read in one glance. */
const GROUPS = 4;
const GROUP_LENGTH = 4;

/**
 * The largest multiple of the alphabet size that fits in a byte.
 *
 * Bytes at or above this are discarded rather than reduced modulo the
 * alphabet, which would make the first few symbols marginally more likely
 * than the rest. The bias is small and the fix is three lines, so there is no
 * reason to carry it in the one place the system mints a credential.
 */
const UNBIASED_CEILING = Math.floor(256 / ALPHABET.length) * ALPHABET.length;

/**
 * A single-use password for a member who has no credential yet.
 *
 * 16 symbols from a 56-character alphabet is about 93 bits — far beyond what
 * scrypt at the configured cost needs to be unguessable, and the point is
 * that it never has to be memorable: it exists to be used once and replaced.
 *
 * This is returned to the inviting administrator **once** and is not stored
 * anywhere in recoverable form; only its scrypt hash reaches the database.
 */
export function generateTemporaryPassword(): string {
  const groups: string[] = [];

  for (let group = 0; group < GROUPS; group += 1) {
    let text = "";
    while (text.length < GROUP_LENGTH) {
      // A fresh block per group rather than one long draw: rejection means
      // the number of bytes consumed is not known in advance.
      for (const byte of randomBytes(GROUP_LENGTH * 2)) {
        if (byte >= UNBIASED_CEILING) continue;
        text += ALPHABET[byte % ALPHABET.length];
        if (text.length === GROUP_LENGTH) break;
      }
    }
    groups.push(text);
  }

  return groups.join("-");
}
