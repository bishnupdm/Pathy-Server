/**
 * Status value sets.
 *
 * Stored as `varchar` guarded by a CHECK constraint rather than a PostgreSQL
 * `ENUM` type. Both enforce the same values; the difference is what happens
 * when the set changes. Adding to a native enum cannot be undone — values
 * cannot be dropped or renamed without rebuilding the type and every column
 * using it — whereas a CHECK constraint is replaced in one reversible
 * migration. Over eighteen phases of evolving requirements, that matters
 * more than the few bytes a native enum saves.
 */

/** Accounts and tenancies, which can be suspended without being deleted. */
export const ACCOUNT_STATUSES = ["ACTIVE", "SUSPENDED", "INACTIVE"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** A laboratory, which also waits to be approved after signing itself up. */
export const TENANT_STATUSES = ["PENDING", ...ACCOUNT_STATUSES] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

/**
 * The status of the one row in `tenants` that is no laboratory: it holds the test
 * list new laboratories are given (docs/DATABASE.md §52.1). Not among the statuses
 * above, because nothing may move a laboratory into it or out of it.
 */
export const MASTER_STATUS = "MASTER";

/** Configuration records, which are simply in use or retired. */
export const RECORD_STATUSES = ["ACTIVE", "INACTIVE"] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

/** How a test parameter's result is captured and validated. */
export const PARAMETER_DATA_TYPES = ["NUMERIC", "TEXT", "OPTION", "BOOLEAN"] as const;
export type ParameterDataType = (typeof PARAMETER_DATA_TYPES)[number];

/**
 * Who a reference range applies to. `ANY` is the fallback used when a range
 * does not vary by sex.
 */
export const REFERENCE_GENDERS = ["MALE", "FEMALE", "OTHER", "ANY"] as const;
export type ReferenceGender = (typeof REFERENCE_GENDERS)[number];

/** Unit for a reference range's age bounds — neonatal ranges need days. */
export const AGE_UNITS = ["DAY", "MONTH", "YEAR"] as const;
export type AgeUnit = (typeof AGE_UNITS)[number];

/**
 * A patient's recorded sex.
 *
 * Deliberately not `REFERENCE_GENDERS`: that set carries `ANY`, which is a
 * property of a reference range ("applies whatever the patient's sex"), not
 * something a person can be. Sharing one set would let `ANY` be stored on a
 * patient, and a range would then match them by accident.
 */
export const PATIENT_GENDERS = ["MALE", "FEMALE", "OTHER"] as const;
export type PatientGender = (typeof PATIENT_GENDERS)[number];

/** ABO/Rh groups. Optional on a patient — it is frequently not known at registration. */
export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

/**
 * A visit's business status (docs/DATABASE.md §18).
 *
 * Business status only. Whether the record has reached the server is a
 * separate concept with a separate vocabulary, and the two are never merged
 * into one field (docs/PRD.md §16, docs/ARCHITECTURE.md §19).
 *
 * `OPEN` is a visit still being worked; `COMPLETED` closes it; `CANCELLED`
 * is terminal. A visit is never deleted — orders reference it.
 */
export const VISIT_STATUSES = ["OPEN", "COMPLETED", "CANCELLED"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

/**
 * An order's business status.
 *
 * `CONFIRMED` is where an order starts. The documents name exactly one order
 * status — docs/PRD.md §16 uses "Order Status: CONFIRMED" while the sync
 * status alongside it is still `PENDING` — so an order is confirmed from the
 * moment it is placed, whether or not the server has heard about it yet.
 * There is no draft stage: a receptionist picks tests and saves.
 *
 * `IN_PROGRESS` and `COMPLETED` are driven by the sample and result
 * workflows of Phases 10 and 11, not by anything in Phase 8.
 *
 * Business status only. Whether the record has reached the server is a
 * separate concept with a separate vocabulary, and the two are never merged
 * into one field (docs/PRD.md §16, docs/PHASES.md §21).
 */
export const ORDER_STATUSES = ["CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * A single ordered test's status.
 *
 * Separate from the order's, because one test can be withdrawn while the
 * rest of the order proceeds — the patient declines it, or the sample for it
 * is unusable.
 */
export const ORDER_ITEM_STATUSES = ["PENDING", "IN_PROGRESS", "COMPLETED", "CANCELLED"] as const;
export type OrderItemStatus = (typeof ORDER_ITEM_STATUSES)[number];

/**
 * How urgently an order is to be worked.
 *
 * **Inferred, not documented.** `docs/DATABASE.md` §19 lists a `priority`
 * column without saying what may go in it. These are the three tiers a
 * laboratory actually distinguishes: routine work, something wanted today,
 * and something wanted now. Confirm the set before Phase 10 builds
 * worklist ordering on it.
 */
export const ORDER_PRIORITIES = ["ROUTINE", "URGENT", "STAT"] as const;
export type OrderPriority = (typeof ORDER_PRIORITIES)[number];

/**
 * A specimen's business status (docs/DATABASE.md §23, docs/PHASES.md §16).
 *
 * **Inferred, not documented.** §16 draws the workflow — Sample Required →
 * Barcode → Collection → Reception → Processing — without naming the value
 * set, exactly as §19 did for `priority`. These are the four states the
 * phase's own task list implies: a sample is planned, then taken from the
 * patient, then accepted by the laboratory, or refused.
 *
 * `PENDING` is where a sample starts: the order says it is needed and
 * nobody has drawn it yet. There is no state between `RECEIVED` and a
 * result — "Processing" in the workflow diagram is what Phase 11 does to a
 * received sample, and inventing a status for it now would mean two things
 * claiming to say whether work has started. **Confirm this set before Phase
 * 11 builds result entry on it.**
 *
 * Business status only, never synchronisation status (docs/PRD.md §16).
 */
export const SAMPLE_STATUSES = ["PENDING", "COLLECTED", "RECEIVED", "REJECTED"] as const;
export type SampleStatus = (typeof SAMPLE_STATUSES)[number];

/**
 * What happened to a sample (docs/DATABASE.md §24).
 *
 * One value per transition, plus the creation that starts the history. The
 * set deliberately mirrors `SAMPLE_STATUSES` rather than describing
 * something separate: the event log is the audit of how a sample reached
 * the status it holds, so every status change must have a name here.
 */
export const SAMPLE_EVENT_TYPES = ["CREATED", "COLLECTED", "RECEIVED", "REJECTED"] as const;
export type SampleEventType = (typeof SAMPLE_EVENT_TYPES)[number];

/**
 * An invoice's status (docs/DATABASE.md §21).
 *
 * Derived from money, not chosen: `ISSUED` is unpaid, `PARTIALLY_PAID` has
 * something against it, `PAID` is settled. The database recomputes the value
 * from `paid_amount` whenever a payment lands, and a CHECK constraint
 * refuses any row where the three disagree — so this is never a field an
 * operator sets.
 *
 * `CANCELLED` is the one exception, because it is not derivable from an
 * amount: it records that the invoice was withdrawn. It is only reachable
 * while nothing has been paid.
 *
 * Business status only. Whether the record has reached the server is a
 * separate concept with a separate vocabulary (docs/PRD.md §16).
 */
export const INVOICE_STATUSES = ["ISSUED", "PARTIALLY_PAID", "PAID", "CANCELLED"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/**
 * A payment's status.
 *
 * A payment is an event, so it is never edited and never deleted — the two
 * values are "it happened" and "it was reversed". A `VOIDED` payment stays
 * on the invoice's history and stops counting towards `paid_amount`, which
 * is what makes a mis-keyed receipt correctable without erasing it
 * (docs/DATABASE.md §43).
 */
export const PAYMENT_STATUSES = ["COMPLETED", "VOIDED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** How money changed hands (docs/DESIGN.md §38). */
export const PAYMENT_METHODS = ["CASH", "UPI", "CARD", "BANK_TRANSFER", "OTHER"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** What the laboratory spends money on (docs/DATABASE.md §48). */
export const EXPENSE_CATEGORIES = [
  "REAGENTS",
  "CONSUMABLES",
  "SALARY",
  "RENT",
  "UTILITIES",
  "EQUIPMENT",
  "MAINTENANCE",
  "OUTSIDE_LAB",
  "TRANSPORT",
  "OFFICE",
  "MARKETING",
  "TAXES",
  "OTHER",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** A voided expense stays on the list and leaves every total. */
export const EXPENSE_STATUSES = ["RECORDED", "VOIDED"] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

/**
 * What shape a test's result takes (docs/PHASES.md Phase 11.1).
 *
 * This is the field the whole of Phase 11 branches on: it decides the entry
 * screen, which result table the value lands in, and the report layout. It
 * lives on the **test** rather than being inferred from whether parameters
 * exist, because "no parameters configured yet" and "this test is a
 * histopathology narrative" are different states and inference cannot tell
 * them apart.
 *
 * Three values, because §17 says three disciplines and "one lifecycle, three
 * result shapes". `QUANTITATIVE` is the default: it is what the existing
 * `test_parameters` machinery already describes, so every test configured
 * before this phase keeps behaving as it did.
 */
export const RESULT_TYPES = ["QUANTITATIVE", "MICROBIOLOGY", "NARRATIVE"] as const;
export type ResultType = (typeof RESULT_TYPES)[number];

/**
 * What a stored block of report prose is for.
 *
 * **Inferred, not documented.** Phase 11.1 asks for "interpretation and
 * comment templates per test" without distinguishing them. They are kept as
 * one table with a kind rather than two tables because they differ only in
 * where a report prints them — an interpretation sits under the values it
 * explains, a comment sits at the foot — and every other behaviour
 * (tenant-owned, per test, retired never deleted) is identical.
 */
export const TEST_TEMPLATE_KINDS = ["INTERPRETATION", "COMMENT"] as const;
export type TestTemplateKind = (typeof TEST_TEMPLATE_KINDS)[number];

/**
 * An organism's Gram reaction.
 *
 * `NOT_APPLICABLE` is not padding: a yeast, a mould and a parasite all
 * belong in an organism master and none of them has a Gram reaction.
 * Without the value the column would have to be null for them, which reads
 * as "not recorded yet" rather than "does not apply".
 */
export const GRAM_STAINS = ["POSITIVE", "NEGATIVE", "VARIABLE", "NOT_APPLICABLE"] as const;
export type GramStain = (typeof GRAM_STAINS)[number];

/**
 * How a released report reaches the patient (docs/PHASES.md Phase 12.3).
 *
 * `COUNTER` is the one with no external dependency and the fallback when
 * every other channel fails, which is why the phase says to build it first.
 * It is not a send at all: it records that the document was produced for
 * collection.
 *
 * `WHATSAPP` sends a **tokenised link, never the document** — a forwarded
 * attachment is an uncontrolled disclosure of a medical record.
 */
export const DELIVERY_CHANNELS = ["COUNTER", "EMAIL", "WHATSAPP"] as const;
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];

/**
 * Where one delivery has got to (docs/PHASES.md Phase 12.3).
 *
 * **Inferred, not documented.** The phase names a `status` column without a
 * value set, as §19 did for `priority`.
 *
 * `PENDING` is queued; `SENDING` is claimed by a worker and in flight;
 * `SENT` reached the channel; `FAILED` did not, and says why. A row stuck in
 * `SENDING` is a worker that died mid-send, which is a visible state rather
 * than a lost job.
 *
 * `CANCELLED` is for a delivery whose report was amended before it went
 * out. Sending a superseded document because it happened to be queued is
 * worse than not sending it.
 *
 * Business status only, never synchronisation status (docs/PRD.md §16).
 */
export const DELIVERY_STATUSES = ["PENDING", "SENDING", "SENT", "FAILED", "CANCELLED"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/**
 * What happened when somebody opened a tokenised report link.
 *
 * Every access is logged, which the phase asks for in those words — and a
 * refused one is the access worth logging most, because a run of them is
 * what a leaked link looks like.
 */
export const LINK_ACCESS_OUTCOMES = ["SERVED", "EXPIRED", "RATE_LIMITED", "REVOKED"] as const;
export type LinkAccessOutcome = (typeof LINK_ACCESS_OUTCOMES)[number];

/**
 * A report's business status (docs/DATABASE.md §27, docs/PHASES.md Phase
 * 12.2).
 *
 * **Inferred, not documented.** §27 lists a `status` column without naming
 * its values, exactly as §19 did for `priority`. `docs/DESIGN.md` §36 lists
 * five states for the *screen* — Draft, Generated, Ready for Review,
 * Verified, Released — but three of those describe the results a report is
 * built from rather than the document, and results have their own status
 * set. These are the three the document itself can be in.
 *
 * `GENERATED` is a document that exists and has never been released.
 * `RELEASED` is one whose current version has gone to the patient.
 *
 * `AMENDED` is the state that matters clinically and that the other two
 * cannot express: a released version has been superseded by a newer one
 * that has **not** been released, so what the patient holds is no longer
 * what the laboratory believes. A report sitting in that window needs to be
 * visible as such, not filed back under "generated".
 *
 * Business status only, never synchronisation status (docs/PRD.md §16).
 */
export const REPORT_STATUSES = ["GENERATED", "RELEASED", "AMENDED"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/**
 * What a culture grew (docs/PHASES.md Phase 11.3).
 *
 * **Partly inferred.** The phase names "growth or no growth"; the third
 * value is the everyday urine-culture finding that neither of those can
 * report honestly. Mixed growth is a statement that the specimen was
 * contaminated and nothing can be isolated from it — recording it as
 * `GROWTH` would demand an organism nobody identified, and as `NO_GROWTH`
 * would tell a clinician the specimen was clear when it was unusable.
 *
 * NULL is the fourth state and not a value: nobody has read the plate yet.
 * A CHECK constraint refuses a submitted culture that still says nothing.
 */
export const CULTURE_RESULTS = ["NO_GROWTH", "GROWTH", "MIXED_GROWTH"] as const;
export type CultureResult = (typeof CULTURE_RESULTS)[number];

/**
 * How an isolate answered one antibiotic — S, I, R (docs/PHASES.md Phase
 * 11.3).
 *
 * Spelled out rather than stored as the single letters a report prints,
 * for the reason every other status set in this file is: `R` and `I` are
 * unreadable in a database row, and the report is free to abbreviate what
 * the column spells.
 */
export const SUSCEPTIBILITIES = ["SUSCEPTIBLE", "INTERMEDIATE", "RESISTANT"] as const;
export type Susceptibility = (typeof SUSCEPTIBILITIES)[number];

/**
 * A result's business status (docs/DATABASE.md §25, docs/PHASES.md §17).
 *
 * One lifecycle for all three disciplines. A quantitative parameter, a
 * susceptibility grid and a histopathology narrative are different records
 * in three different tables, and all three move through these five states
 * — so the set is shared rather than repeated per result shape, and so is
 * the service that moves them (`ResultLifecycleService`).
 *
 * `DRAFT` is working state: keyed in, saved, and freely changed by whoever
 * is entering it. `SUBMITTED` is the point the value stops being theirs —
 * calculated parameters have been evaluated, flags assigned and a
 * `result_versions` row written, and from here a change is a new version
 * rather than an edit (Phase 11.5).
 *
 * `UNDER_VERIFICATION` and `VERIFIED` are reached by Phase 11.5, and
 * `RELEASED` by Phase 12. All five existed from the start because they are
 * the documented set, and a CHECK constraint widened later is a migration
 * over live results.
 *
 * Business status only, never synchronisation status (docs/PRD.md §16).
 */
export const RESULT_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "UNDER_VERIFICATION",
  "VERIFIED",
  "RELEASED",
] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];

/**
 * How a measured value compares with the reference range that applied to it
 * (docs/PHASES.md Phase 11.2).
 *
 * **Inferred, not documented.** §25 names a `flag` column without saying
 * what may go in it. These are the four abnormalities a laboratory
 * distinguishes plus the normal case: outside the reference range, and
 * outside the critical bounds that make a value a telephone call rather
 * than a line on a report.
 *
 * Critical outranks high and low rather than sitting beside them: a value
 * past `critical_high` is also past `high_value`, and reporting it as
 * merely high would lose the only part that needs acting on tonight.
 *
 * A NULL flag is not a fifth value but the absence of an interpretation —
 * a text result, or a numeric one with no range configured for this
 * patient's sex and age. "Normal" and "nothing to compare against" are
 * different statements and the column keeps them apart.
 */
export const RESULT_FLAGS = ["NORMAL", "LOW", "HIGH", "CRITICAL_LOW", "CRITICAL_HIGH"] as const;
export type ResultFlag = (typeof RESULT_FLAGS)[number];

/** The two flags that require an acknowledgement record before release. */
export const CRITICAL_FLAGS: readonly ResultFlag[] = ["CRITICAL_LOW", "CRITICAL_HIGH"];

/**
 * How an external laboratory returns its report (docs/PHASES.md Phase 19).
 *
 * **Inferred, not documented** — no phase named this module, so no document
 * named its value set. These are the five ways a reference laboratory
 * actually hands a result back, and the column exists so the person chasing
 * an overdue referral knows where to look for it rather than guessing.
 *
 * It describes how the *external* laboratory delivers to **us**. It is
 * deliberately not `DELIVERY_CHANNELS`, which is how **we** deliver to a
 * patient: that set carries `COUNTER` and `WHATSAPP`, neither of which is a
 * way a laboratory transmits a report to another laboratory, and sharing one
 * set would let a referral claim it arrives at a counter.
 */
export const EXTERNAL_REPORT_METHODS = [
  "PORTAL",
  "EMAIL",
  "COURIER",
  "HAND_DELIVERY",
  "OTHER",
] as const;
export type ExternalReportMethod = (typeof EXTERNAL_REPORT_METHODS)[number];

/**
 * Where an outsourced test has got to (docs/PHASES.md Phase 19).
 *
 * **Logistics only, and that is the whole point.** The brief this module was
 * built from proposed a lifecycle ending `Under internal verification →
 * Verified → Completed`, and the first two of those already exist as
 * `RESULT_STATUSES` on the result itself, owned by `ResultLifecycleService`.
 * Storing them again here would create two records claiming to say whether a
 * finding is signed — and the one a report reads would not be the one a
 * referral screen shows. So this set says where the *specimen and the paper*
 * are, and the clinical state is read from `order_item_results` beside it.
 *
 * This is the same separation the brief itself asks for one level up ("do
 * not combine external referral status with the original order status"),
 * applied once more: an order can be `IN_PROGRESS` while one of its tests is
 * `DISPATCHED` and another is already `COMPLETED`.
 *
 * `DRAFT` is a referral somebody has begun and not committed to.
 * `AWAITING_DISPATCH` is committed and waiting for a consignment —
 * reachable only once a specimen has been received, because a laboratory
 * cannot send what it does not hold (see `ReferralLifecycleService`).
 * `ACKNOWLEDGED` is the external laboratory confirming arrival, which is
 * distinct from `DISPATCHED`: a consignment that left here and was never
 * acknowledged is the one worth telephoning about.
 * `REJECTED` is the external laboratory refusing the specimen, and is
 * terminal — a fresh referral replaces it, exactly as a rejected sample is
 * replaced rather than revived.
 *
 * All nine values exist from the first migration even though Stage 2 cannot
 * reach four of them. `RESULT_STATUSES` records the reason: a CHECK
 * constraint widened later is a migration over live rows.
 *
 * Business status only, never synchronisation status (docs/PRD.md §16).
 */
export const REFERRAL_STATUSES = [
  "DRAFT",
  "AWAITING_DISPATCH",
  "DISPATCHED",
  "ACKNOWLEDGED",
  "PROCESSING",
  "RESULT_RECEIVED",
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

/**
 * What happened to a referral (docs/PHASES.md Phase 19).
 *
 * Modelled on `SAMPLE_EVENT_TYPES`: one value per transition, plus the
 * creation that starts the history. Three values do **not** mirror a status,
 * and they are why this table exists rather than a status column alone —
 * `FOLLOW_UP` is somebody having telephoned, `DELAY_NOTED` is the external
 * laboratory saying why it is late, and `COST_UPDATED` is the invoice
 * arriving for less than was quoted. None changes where the referral is;
 * all three are what the person chasing it needs to read.
 */
export const REFERRAL_EVENT_TYPES = [
  "CREATED",
  "DISPATCHED",
  "ACKNOWLEDGED",
  "PROCESSING",
  "RESULT_RECEIVED",
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
  "FOLLOW_UP",
  "DELAY_NOTED",
  "COST_UPDATED",
] as const;
export type ReferralEventType = (typeof REFERRAL_EVENT_TYPES)[number];

/**
 * What this laboratory owes the external one (docs/PHASES.md Phase 19).
 *
 * Deliberately **not** `INVOICE_STATUSES`. That set is derived from money by
 * the database — `paid_amount` decides it and a CHECK constraint refuses any
 * row where the two disagree — because an invoice this laboratory issues is
 * settled by payments it records. This is the other direction: a supplier's
 * bill, settled outside this system by a bank transfer nobody keys in here,
 * so it is a state somebody *states* rather than one arithmetic produces.
 * Sharing the invoice set would imply a `payments` ledger behind it that
 * does not exist.
 *
 * `PENDING` is work sent with no bill yet. `PAYABLE` is a bill received and
 * agreed. `DISPUTED` is one received and not agreed, which is the state a
 * monthly reconciliation actually turns up and which `PENDING` cannot
 * express.
 */
export const REFERRAL_COST_STATUSES = ["PENDING", "PAYABLE", "PAID", "DISPUTED"] as const;
export type ReferralCostStatus = (typeof REFERRAL_COST_STATUSES)[number];
