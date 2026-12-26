import { Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";

/** The identifier families this service issues. */
export const NumberScope = {
  PATIENT: "PATIENT",
  VISIT: "VISIT",
  ORDER: "ORDER",
  INVOICE: "INVOICE",
  PAYMENT: "PAYMENT",
  SAMPLE: "SAMPLE",
  REPORT: "REPORT",
  REFERRAL: "REFERRAL",
  DISPATCH: "DISPATCH",
} as const;

export type NumberScope = (typeof NumberScope)[keyof typeof NumberScope];

/** Prefix each family's identifiers carry, so a code is readable on sight. */
const PREFIX: Record<NumberScope, string> = {
  PATIENT: "P",
  VISIT: "V",
  // None: a registration number is digits only (`2600006`), which is also
  // what keeps it from being mistaken for a patient code.
  ORDER: "",
  INVOICE: "INV",
  // A payment's business identifier is the receipt number the patient is
  // handed, and "RCP" is what it says on the paper (docs/PRD.md §17).
  PAYMENT: "RCP",
  // A sample's business identifier *is* its barcode — there is no second
  // number printed on the tube. Unpartitioned, so it is unique across the
  // whole laboratory: a sample drawn at one branch is scanned at another,
  // and two branches issuing "S-2026-000001" would collide on arrival
  // (docs/DATABASE.md §23).
  SAMPLE: "S",
  // Only for an order numbered before `2600006`: see `reportNumberFor`.
  REPORT: "REP",
  // Unpartitioned, like SAMPLE and for the same reason: a referral number
  // is quoted back by an external laboratory that has no idea which of our
  // branches sent the specimen, and two branches issuing
  // "REF-2026-000001" would collide the moment one of them telephoned.
  REFERRAL: "REF",
  // A consignment handed to a courier. "DSP" rather than "D", which reads
  // as nothing in particular on a manifest.
  DISPATCH: "DSP",
};

/** Zero padding. Six digits is a million a year per counter. */
const WIDTH = 6;

/**
 * Padding for a registration number, after its two-digit year. A branch that
 * passes 99,999 in a year simply gets a longer number, still unique.
 */
const ORDER_WIDTH = 5;

/** `scope_key` for a family that is not partitioned within the tenant. */
const NO_PARTITION = "-";

/** `period` for a family whose count never restarts. */
const NO_PERIOD = "-";

/**
 * Added to a patient's count, so the first is `P10001` and every code is
 * five digits from the start without zero padding.
 */
const PATIENT_BASE = 10_000n;

/**
 * Server assignment of business identifiers (docs/DATABASE.md §37).
 *
 * UUID identity and business numbering are separate concepts
 * (docs/DATABASE.md §3). A client may mint the UUID of a patient it creates
 * offline; it may never mint the patient code, because the code comes from a
 * counter shared by everyone in the laboratory and only the server holds it.
 *
 * ## Why this is not a PostgreSQL sequence
 *
 * A sequence is global to the database, and these counters are per tenant —
 * and, for visits, per branch. One sequence per tenant per branch per year
 * is a DDL statement executed at runtime, which is both a privilege this
 * application should not hold and a migration story nobody wants. A counter
 * row is ordinary data.
 *
 * ## Why it is race-free
 *
 * `INSERT … ON CONFLICT DO UPDATE … RETURNING` is a single statement, so
 * PostgreSQL takes the row lock itself and two concurrent callers are
 * serialised by the database rather than by anything this code does. There
 * is no read-then-write window to lose.
 *
 * ## Why the caller passes an EntityManager
 *
 * Allocation must join the transaction that inserts the record. Rolled back
 * together, a failed registration leaves no gap in the numbering; committed
 * together, a code is never issued for a row that does not exist. The row
 * lock is held until that transaction ends, which serialises registration
 * within one laboratory — correct, and at laboratory volumes not a cost
 * worth trading gapless numbering for.
 *
 * ## Tenant scoping
 *
 * This is one of the genuine exceptions to routing every query through
 * `TenantScopedRepository`: the statement is an upsert with a RETURNING
 * clause, which that wrapper does not express. The tenant is not thereby
 * unscoped — `tenantId` arrives from the caller's server-derived
 * `TenantContext` and is part of the primary key, so a counter is physically
 * incapable of being shared between laboratories.
 */
@Injectable()
export class NumberingService {
  /**
   * A report's number: its order's, with an R in front — `R2600456`.
   *
   * There is one report per order, so a second count would only give a
   * patient two numbers for one set of findings. Null for an order numbered
   * the older way (`ORD-2026-000006`), whose report takes `next` instead.
   */
  reportNumberFor(orderNumber: string): string | null {
    return /^\d+$/.test(orderNumber) ? `R${orderNumber}` : null;
  }

  /**
   * Take the next identifier in a family, as `INV-2026-000123` — or, for a
   * patient, as `P10001`, and for an order, as `2600123`.
   *
   * A patient code carries no year and its count never restarts: a patient
   * is registered once and returns for years, whereas an order or a bill
   * belongs to a date. Codes issued before this format (`P-2026-000008`)
   * are kept as they are; the hyphens mean the two can never collide.
   *
   * An order's number is the "Reg. no." staff read aloud and type, so it is
   * the two-digit year and the count with nothing between them. Orders
   * numbered before this keep `ORD-2026-000006`; the letters mean the two
   * can never collide. Treat both as opaque text.
   *
   * @param manager  the transaction the record itself is being written in
   * @param tenantId from the request's `TenantContext`, never from a client
   * @param scopeKey a branch id where the family is numbered per branch
   */
  async next(
    manager: EntityManager,
    scope: NumberScope,
    tenantId: string,
    scopeKey: string = NO_PARTITION,
    now: Date = new Date(),
  ): Promise<string> {
    const isPatient = scope === NumberScope.PATIENT;
    const period = isPatient ? NO_PERIOD : String(now.getUTCFullYear());

    const rows = await manager.query<{ last_value: string }[]>(
      `INSERT INTO "number_counters" ("tenant_id", "scope", "scope_key", "period", "last_value")
       VALUES ($1, $2, $3, $4, 1)
       ON CONFLICT ("tenant_id", "scope", "scope_key", "period")
         DO UPDATE SET "last_value" = "number_counters"."last_value" + 1,
                       "updated_at" = now()
       RETURNING "last_value"`,
      [tenantId, scope, scopeKey, period],
    );

    // `bigint` comes back as a string, and never passes through a double.
    const value = rows[0]?.last_value ?? "1";

    if (isPatient) return `${PREFIX[scope]}${String(PATIENT_BASE + BigInt(value))}`;

    if (scope === NumberScope.ORDER) {
      return `${period.slice(-2)}${value.padStart(ORDER_WIDTH, "0")}`;
    }

    return `${PREFIX[scope]}-${period}-${value.padStart(WIDTH, "0")}`;
  }
}
