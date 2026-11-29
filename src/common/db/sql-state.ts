import { QueryFailedError } from "typeorm";

/**
 * The PostgreSQL error codes this application reacts to.
 *
 * Reacting to a SQLSTATE rather than to a message is what keeps error
 * handling stable: the code is contract, the message is prose that changes
 * between server versions and locales.
 */
export const SqlState = {
  /** A unique index or primary key rejected the row. */
  UNIQUE_VIOLATION: "23505",
  /**
   * `ON DELETE RESTRICT` refused a delete.
   *
   * Note that this is `restrict_violation`, **not** `foreign_key_violation`
   * (23503) — 23503 is what `NO ACTION` and insert-time violations raise.
   * The schema uses RESTRICT on the references that matter, so checking only
   * 23503 would let every blocked delete escape as a 500.
   */
  RESTRICT_VIOLATION: "23001",
  FOREIGN_KEY_VIOLATION: "23503",
  /** A CHECK constraint rejected the row — a value the schema calls impossible. */
  CHECK_VIOLATION: "23514",
} as const;

/**
 * The SQLSTATE behind a failed query, or undefined if this is not one.
 *
 * Read from the driver error, falling back to the wrapper: TypeORM copies the
 * driver's properties onto `QueryFailedError`, but which of the two carries
 * `code` depends on the path the query took.
 */
export function sqlStateOf(error: unknown): string | undefined {
  if (!(error instanceof QueryFailedError)) return undefined;

  const driver = error.driverError as { code?: unknown } | undefined;
  if (typeof driver?.code === "string") return driver.code;

  const own = (error as unknown as { code?: unknown }).code;
  return typeof own === "string" ? own : undefined;
}
