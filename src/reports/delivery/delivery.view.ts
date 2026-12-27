import type {
  DeliveryChannel,
  DeliveryStatus,
  LinkAccessOutcome,
} from "../../database/entities/status.js";
import type { ReportDelivery } from "../entities/report-delivery.entity.js";

/** One delivery on the wire (docs/DATABASE.md §28.1, docs/API.md §21). */
export interface DeliveryView {
  id: string;
  reportId: string;
  reportVersionId: string;
  branchId: string;
  channel: DeliveryChannel;
  destination: string | null;
  status: DeliveryStatus;
  attempts: number;
  nextAttemptAt: Date;
  sentAt: Date | null;
  failureReason: string | null;
  /**
   * Whether a link stands, and until when — **never the token**.
   *
   * Only its digest is stored, so there is nothing to return even if a
   * caller wanted it. A screen showing "link expires on the 3rd" needs the
   * date and has no business with the credential.
   */
  hasLink: boolean;
  linkExpiresAt: Date | null;
  requestedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  report?: { id: string; reportNumber: string } | null;
}

/** Whether a channel could be used for one report, and why not where not. */
export interface ChannelOfferView {
  channel: DeliveryChannel;
  available: boolean;
  /** In words a receptionist can act on. Null when the channel is offered. */
  reason: string | null;
  /** Where it would go. Null for the counter, which reaches nobody. */
  destination: string | null;
  /**
   * Only on `WHATSAPP`: whether somebody here can send it from the laboratory's
   * own WhatsApp. It needs no account with Meta, so it has its own answer.
   */
  byHand?: {
    available: boolean;
    reason: string | null;
    /** The reason is something on the patient's own record, so it is put right there. */
    onPatient: boolean;
  };
}

/**
 * A message for somebody to send from the laboratory's own WhatsApp.
 *
 * The one answer that carries a report link. Only its digest is kept, so it
 * cannot be asked for again: a second message is a second link.
 */
export interface WhatsAppMessageView {
  delivery: DeliveryView;
  /** Digits with the country, as WhatsApp's own links take it. */
  phone: string;
  text: string;
}

/** One opening of a tokenised link (docs/DATABASE.md §28.2). */
export interface LinkAccessView {
  id: string;
  outcome: LinkAccessOutcome;
  ipAddress: string | null;
  userAgent: string | null;
  accessedAt: Date;
}

export function deliveryView(delivery: ReportDelivery): DeliveryView {
  return {
    id: delivery.id,
    reportId: delivery.reportId,
    reportVersionId: delivery.reportVersionId,
    branchId: delivery.branchId,
    channel: delivery.channel,
    destination: delivery.destination,
    status: delivery.status,
    attempts: delivery.attempts,
    nextAttemptAt: delivery.nextAttemptAt,
    sentAt: delivery.sentAt,
    failureReason: delivery.failureReason,
    hasLink: delivery.tokenHash !== null,
    linkExpiresAt: delivery.tokenExpiresAt,
    requestedBy: delivery.requestedBy,
    createdAt: delivery.createdAt,
    updatedAt: delivery.updatedAt,
    // Relations only when they were loaded: an absent key says "not asked
    // for", where null would claim there is none.
    ...(delivery.report !== undefined
      ? {
          report: delivery.report
            ? { id: delivery.report.id, reportNumber: delivery.report.reportNumber }
            : null,
        }
      : {}),
  };
}
