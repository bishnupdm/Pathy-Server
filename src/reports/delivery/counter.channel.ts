import { Injectable } from "@nestjs/common";

import type { DeliveryChannel } from "../../database/entities/status.js";
import type { DeliveryChannelSender } from "./delivery-channel.js";

/**
 * The counter (docs/PHASES.md Phase 12.3 — "build this one first").
 *
 * It sends nothing, and that is the point. A counter delivery records that
 * the document was produced for the patient to collect: staff download and
 * print it from the report screen, and this row is the note that it
 * happened.
 *
 * So it is **always available** and it never fails. That is exactly why the
 * phase calls it the fallback when every other channel fails: it has no
 * external dependency to fail. A laboratory with no SMTP server and no
 * WhatsApp account can still deliver every report it issues.
 *
 * It is implemented as a channel rather than special-cased in the service so
 * that "which channels can this patient have" has one answer, and so a
 * counter hand-over appears in the same delivery history as an email.
 */
@Injectable()
export class CounterChannel implements DeliveryChannelSender {
  readonly channel: DeliveryChannel = "COUNTER";

  available(): boolean {
    return true;
  }

  unavailableReason(): string {
    return "";
  }

  /**
   * Nothing to do.
   *
   * The document is fetched by whoever is standing at the counter, through
   * the ordinary authenticated route. Marking the delivery sent is the
   * service's job, not a send.
   */
  async send(): Promise<void> {
    return Promise.resolve();
  }
}
