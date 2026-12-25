import { randomInt } from "node:crypto";

/**
 * What a Lab ID is — `tenants.code`.
 *
 * Asked for directly, 2026-12-25: *auto-generated, unique, random, letters
 * and numbers, nine characters.* The column has always been unique
 * (`uq_tenants_code`); it accepted any 50 characters, which is how a
 * laboratory ends up identified as `Sunrise Labs (Bandra)` — a string that
 * cannot be read down a telephone, typed into a log search, or put in a
 * header value without escaping.
 *
 * It is the identifier the server stamps on every one of that laboratory's
 * requests (`common/http/lab-id.ts`) and the one the laboratory is asked to
 * quote when something breaks, so its shape is a property of the support
 * process rather than a cosmetic preference:
 *
 * - **Exactly nine characters**, uppercase A-Z and 0-9 — no spaces,
 *   punctuation or lowercase. Nothing is lost when somebody reads it aloud
 *   and nothing has to be escaped in a header, a log line or a URL.
 * - **At least one letter and at least one digit.** A nine-digit number
 *   reads as a phone number and a nine-letter code reads as a word somebody
 *   chose; one of each says "this is an identifier" at a glance.
 * - **Nobody picks one.** It is minted, never chosen — see `generateLabId`.
 *
 * ## The database is the authority
 *
 * `ck_tenants_code_format` enforces exactly this, so a code that reaches the
 * table some other way is still refused. The rule is **stated twice on
 * purpose** — here and in migration `LabIdNineCharacters` — because a
 * migration is an immutable snapshot and may not import application code
 * (`AGENTS.md`). PostgreSQL's regular expressions have no lookahead, so
 * there it is three expressions: nine characters, one letter, one digit.
 * They are the same rule. If it changes, the change is a new migration.
 */
export const LAB_ID_LENGTH = 9;

/** Nine of `[A-Z0-9]`, carrying at least one letter and at least one digit. */
export const LAB_ID_PATTERN = /^(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*[0-9])[A-Z0-9]{9}$/;

/** Says what is wanted, for the one place that can still be handed a wrong one. */
export const LAB_ID_RULE =
  "A Lab ID is nine characters of uppercase letters and digits, with at least one of each.";

/**
 * The alphabet a new Lab ID is drawn from.
 *
 * `I`, `O`, `0` and `1` are left out. This identifier's whole job is to be
 * transcribed — read off a screen into a message, read down a telephone,
 * typed into a log search — and those four are the characters that get
 * transcribed as each other. Excluding them costs 1.5 bits per character
 * against 32⁹ ≈ 3.5 × 10¹³ possibilities, which is not a budget worth
 * defending.
 *
 * Note that it keeps letters and digits in the same alphabet rather than
 * alternating them by position: a fixed `AAA000AAA` shape would be a pattern
 * somebody starts to rely on.
 */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function isLabId(value: string): boolean {
  return LAB_ID_PATTERN.test(value);
}

/**
 * A new Lab ID.
 *
 * Random rather than sequential for two reasons: a counter would have to
 * live somewhere, and `NumberingService`'s counters are per-tenant — there
 * is no tenant yet when this is minted — and a sequential id would publish
 * how many laboratories exist on the platform to every one of them.
 *
 * `randomInt` rather than `Math.random` because the crypto source is free
 * here and the alternative is a generator whose output can be reproduced
 * from a timestamp. The id authorises nothing, so this is tidiness rather
 * than a security boundary — nothing anywhere treats a Lab ID as a secret.
 *
 * **Collision is the caller's to handle.** The writer re-rolls against the
 * unique index rather than trusting this function to be unique on its own,
 * the same pairing of a generator with a constraint as everywhere else here.
 *
 * The re-roll loop is for the *rule*, not for collisions: a draw with no
 * digit happens about once in thirteen (24/32 ⁹) and one with no letter
 * about once in 250,000, and re-drawing is unbiased where patching the
 * offending position would not be.
 */
export function generateLabId(): string {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    let candidate = "";
    for (let position = 0; position < LAB_ID_LENGTH; position += 1) {
      candidate += ALPHABET[randomInt(0, ALPHABET.length)];
    }
    if (isLabId(candidate)) return candidate;
  }

  // Unreachable: a hundred independent draws all missing a digit is a
  // probability of 10⁻¹¹³. Thrown rather than returned invalid, because the
  // one thing this must never do is hand back something the database will
  // refuse at the end of a provisioning transaction.
  throw new Error("Could not generate a Lab ID carrying both a letter and a digit.");
}
