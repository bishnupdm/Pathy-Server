import type { DeliveryChannel } from "../../database/entities/status.js";

/** Everything a channel needs to send one report, already resolved. */
export interface Deliverable {
  /** Where it is going — an address or a phone number, already snapshotted. */
  destination: string;
  patientName: string;
  reportNumber: string;
  laboratoryName: string;
  /** Draws the PDF. Only a channel that attaches the document asks. */
  pdf: () => Promise<Buffer>;
  /** The document's filename, for a channel that attaches it. */
  filename: string;
  /**
   * The tokenised link, for a channel that sends one instead of the
   * document. Null where the channel attaches it.
   */
  link: string | null;
}

/**
 * One way a released report reaches the patient
 * (docs/PHASES.md Phase 12.3).
 *
 * The same shape `StorageProvider` and `PdfRenderer` take, for the same
 * reason: the queue should not know whether sending means SMTP, an HTTP call
 * to a messaging provider, or handing paper across a desk. Adding SMS later
 * is a fourth implementation and a value in `DELIVERY_CHANNELS`.
 *
 * ## `available` is separate from `send`
 *
 * A channel with no credentials configured is **unavailable**, and saying so
 * before a delivery is created is the difference between "this laboratory
 * cannot email" and a row that sits in the queue failing five times. The
 * phase's requirement that a failed send be visible does not mean every
 * misconfiguration should become one.
 *
 * ## A thrown error is a failed attempt
 *
 * `send` either returns or throws. The worker turns a throw into a
 * `FAILED`-or-retry decision with the message as `failure_reason`, so a
 * channel's job is to fail with a sentence somebody can act on.
 */
export interface DeliveryChannelSender {
  readonly channel: DeliveryChannel;

  /** Whether this deployment has what this channel needs to send at all. */
  available(): boolean;

  /** Why it is not, for a message a person reads. Empty when it is. */
  unavailableReason(): string;

  send(deliverable: Deliverable): Promise<void>;
}

/** The injection token. An interface does not survive to runtime. */
export const DELIVERY_CHANNELS_TOKEN = Symbol("DELIVERY_CHANNELS");
