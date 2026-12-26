export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

/**
 * What an entry holds: the record's own columns that moved, and what was
 * asked for. The second covers what the first cannot see — a result sheet or
 * a permission list lives in rows other than the one the route names.
 */
export interface AuditChanges {
  fields: FieldChange[];
  sent: unknown;
}

type Row = Record<string, unknown>;

/** Columns that move on every write, or that repeat what the entry says. */
const NOISE = new Set(["id", "tenant_id", "version", "created_at", "updated_at"]);

/** Never written to the log, whatever carries them. */
const SECRET = /password|token|secret|otp|recovery|_hash/i;

const LONGEST_TEXT = 500;
const MOST_ITEMS = 100;

export function fieldChanges(before: Row | null, after: Row | null): FieldChange[] {
  // A new record is described by what was sent, not by every default it got.
  if (!before || !after) return [];

  return Object.keys(after)
    .filter((field) => !NOISE.has(field) && !SECRET.test(field))
    .filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]))
    .map((field) => ({ field, from: redact(before[field]), to: redact(after[field]) }));
}

/** A request body fit to keep: no secrets, and nothing unbounded. */
export function redact(value: unknown): unknown {
  if (typeof value === "string") {
    return value.length > LONGEST_TEXT ? `${value.slice(0, LONGEST_TEXT)}…` : value;
  }
  if (Array.isArray(value)) return value.slice(0, MOST_ITEMS).map(redact);
  if (typeof value !== "object" || value === null) return value;
  // An uploaded file is bytes, and its row already names it.
  if (Buffer.isBuffer(value)) return null;

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !SECRET.test(key))
      .map(([key, inner]) => [key, redact(inner)]),
  );
}
