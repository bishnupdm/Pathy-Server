import type {
  ReferralCostStatus,
  ReferralEventType,
  ReferralStatus,
  ResultType,
} from "../database/entities/status.js";
import type { ExternalReferralEvent } from "./entities/external-referral-event.entity.js";
import type { ExternalReferral } from "./entities/external-referral.entity.js";

/**
 * How far the **finding** has got, as a referral screen shows it.
 *
 * This is the clinical state, and it is read from `order_item_results` — it
 * is never stored on the referral. `REFERRAL_STATUSES` says where the
 * specimen and the paperwork are; this says what the laboratory has said
 * about the patient, and the two are different questions with different
 * owners. A referral can sit at `RESULT_RECEIVED` (the envelope is here)
 * while this reads `NOT_ENTERED` (nobody has keyed it in yet), and that
 * pairing is exactly what the person working the queue needs to see.
 *
 * `NOT_ENTERED` is the honest name for "no result row says anything yet",
 * which includes a blank draft — the same distinction
 * `order_item_results.has_value` draws everywhere else.
 */
export const REFERRAL_RESULT_STAGES = [
  "NOT_ENTERED",
  "IN_PROGRESS",
  "AWAITING_VERIFICATION",
  "VERIFIED",
  "RELEASED",
] as const;
export type ReferralResultStage = (typeof REFERRAL_RESULT_STAGES)[number];

/** One referral on the wire (docs/API.md §22). */
export interface ReferralView {
  id: string;
  referralNumber: string;
  branchId: string;
  status: ReferralStatus;

  order: { id: string; orderNumber: string } | null;
  orderItemId: string;
  patient: { id: string; name: string; code: string | null } | null;
  visitId: string;
  /** The **internal** test — what was ordered and what a report will call it. */
  test: { id: string; name: string; code: string; resultType: ResultType } | null;

  laboratory: {
    id: string;
    name: string;
    code: string;
    phone: string | null;
    email: string | null;
    contactPerson: string | null;
    escalationContact: string | null;
    escalationPhone: string | null;
  } | null;

  /** What the external laboratory calls it, snapshotted when raised. */
  externalTestName: string;
  externalTestCode: string | null;
  externalTestMappingId: string | null;

  /** The specimen already drawn — never a second record for the same draw. */
  sample: { id: string; barcode: string; receivedAt: Date | null } | null;

  turnaroundMinutes: number | null;
  requestedAt: Date;
  requestedBy: string | null;
  expectedResultAt: Date | null;
  /**
   * Past its expected date and still chaseable.
   *
   * Decided in SQL alongside the page, never recomputed in the browser: the
   * list is paginated and filterable on this, and a value the client derived
   * could disagree with the row count it came with.
   */
  overdue: boolean;
  externalReferenceNumber: string | null;
  dispatchedAt: Date | null;
  acknowledgedAt: Date | null;
  resultReceivedAt: Date | null;
  resultReceivedBy: string | null;
  rejectionReason: string | null;
  notes: string | null;

  /** The clinical state, read from `order_item_results`. Never stored here. */
  resultStage: ReferralResultStage;

  /**
   * The money, present only for a caller holding `externalcost:read`.
   *
   * **Omitted, never zeroed** — the rule `DashboardService` follows for a
   * figure the caller cannot see, applied here because what a laboratory
   * pays for an outsourced test is commercially sensitive and is nobody's
   * business at the bench. A zero would read as "this cost nothing".
   */
  cost?: ReferralCostView;

  createdAt: Date;
  updatedAt: Date;
}

/** What one referral costs and whether it has been settled. */
export interface ReferralCostView {
  /** Snapshotted from the mapping when the referral was raised. */
  quotedCost: string;
  /** What they actually billed. Null until the invoice arrives. */
  actualCost: string | null;
  /**
   * `order_items.net_amount` as it stood when the referral was raised.
   *
   * Informational, for margin reporting. Nothing bills from it — the
   * patient's invoice is the order's business and this module never writes
   * to it.
   */
  patientCharge: string | null;
  costStatus: ReferralCostStatus;
  externalInvoiceNumber: string | null;
  costSettledAt: Date | null;
  costNotes: string | null;
}

/** One thing that happened to a referral (docs/DATABASE.md §28.4). */
export interface ReferralEventView {
  id: string;
  eventType: ReferralEventType;
  eventTime: Date;
  performedBy: { id: string; name: string; email: string } | null;
  notes: string | null;
  createdAt: Date;
}

/** What `referralView` needs beyond the row itself. */
export interface ReferralViewExtras {
  resultStage: ReferralResultStage;
  overdue: boolean;
  /** False for a caller without `externalcost:read` — then `cost` is omitted. */
  includeCost: boolean;
}

export function referralView(referral: ExternalReferral, extras: ReferralViewExtras): ReferralView {
  const patient = referral.patient;
  const name = patient
    ? [patient.firstName, patient.lastName].filter(Boolean).join(" ").trim()
    : "";

  const view: ReferralView = {
    id: referral.id,
    referralNumber: referral.referralNumber,
    branchId: referral.branchId,
    status: referral.status,

    order: referral.order
      ? { id: referral.order.id, orderNumber: referral.order.orderNumber }
      : null,
    orderItemId: referral.orderItemId,
    patient: patient
      ? { id: patient.id, name: name === "" ? "—" : name, code: patient.patientCode }
      : null,
    visitId: referral.visitId,
    test: referral.orderItem?.test
      ? {
          id: referral.orderItem.test.id,
          name: referral.orderItem.test.name,
          code: referral.orderItem.test.code,
          resultType: referral.orderItem.test.resultType,
        }
      : null,

    laboratory: referral.externalLaboratory
      ? {
          id: referral.externalLaboratory.id,
          name: referral.externalLaboratory.name,
          code: referral.externalLaboratory.code,
          phone: referral.externalLaboratory.phone,
          email: referral.externalLaboratory.email,
          contactPerson: referral.externalLaboratory.contactPerson,
          escalationContact: referral.externalLaboratory.escalationContact,
          escalationPhone: referral.externalLaboratory.escalationPhone,
        }
      : null,

    externalTestName: referral.externalTestName,
    externalTestCode: referral.externalTestCode,
    externalTestMappingId: referral.externalTestMappingId,

    sample: referral.sample
      ? {
          id: referral.sample.id,
          barcode: referral.sample.barcode,
          receivedAt: referral.sample.receivedAt,
        }
      : null,

    turnaroundMinutes: referral.turnaroundMinutes,
    requestedAt: referral.requestedAt,
    requestedBy: referral.requestedBy,
    expectedResultAt: referral.expectedResultAt,
    overdue: extras.overdue,
    externalReferenceNumber: referral.externalReferenceNumber,
    dispatchedAt: referral.dispatchedAt,
    acknowledgedAt: referral.acknowledgedAt,
    resultReceivedAt: referral.resultReceivedAt,
    resultReceivedBy: referral.resultReceivedBy,
    rejectionReason: referral.rejectionReason,
    notes: referral.notes,

    resultStage: extras.resultStage,

    createdAt: referral.createdAt,
    updatedAt: referral.updatedAt,
  };

  // Omitted, never zeroed, for a caller who may not see it.
  if (extras.includeCost) {
    view.cost = {
      quotedCost: referral.quotedCost,
      actualCost: referral.actualCost,
      patientCharge: referral.patientCharge,
      costStatus: referral.costStatus,
      externalInvoiceNumber: referral.externalInvoiceNumber,
      costSettledAt: referral.costSettledAt,
      costNotes: referral.costNotes,
    };
  }

  return view;
}

export function referralEventView(event: ExternalReferralEvent): ReferralEventView {
  return {
    id: event.id,
    eventType: event.eventType,
    eventTime: event.eventTime,
    performedBy: event.performer
      ? { id: event.performer.id, name: event.performer.name, email: event.performer.email }
      : null,
    notes: event.notes,
    createdAt: event.createdAt,
  };
}
