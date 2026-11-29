import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { APP_CONFIG_KEY } from "../../config/configuration.js";
import type { AppEnvironment } from "../../config/configuration.js";
import type { DeliveryChannel } from "../../database/entities/status.js";
import type { Deliverable, DeliveryChannelSender } from "./delivery-channel.js";

/** How long to wait on the provider before calling the attempt failed. */
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * WhatsApp, via the Business Cloud API (docs/PHASES.md Phase 12.3).
 *
 * ## A tokenised link, never the document
 *
 * The phase is explicit and gives the reason: a forwarded attachment is an
 * uncontrolled disclosure of a medical record. A link can expire, can be
 * rate limited, and every time somebody opens it that is written down —
 * none of which is true of a PDF sitting in a chat that has been forwarded
 * to a family group.
 *
 * So this class never touches `deliverable.pdf`. It refuses to send without
 * a link rather than falling back to attaching one, because a fallback that
 * quietly does the thing the phase forbids is worse than a failure.
 *
 * ## A template, not free text
 *
 * WhatsApp refuses business-initiated free-form messages outside a customer
 * service window, so a report notification has to be a template the provider
 * has approved. The template's name and language are configuration, and its
 * body parameters are supplied positionally — which means the template a
 * laboratory registers has to take them in this order: patient name, report
 * number, link.
 *
 * ## Untested against a live account
 *
 * There are no credentials in this repository, so this has never made a real
 * call. The request shape is Meta's documented Cloud API `messages` endpoint;
 * the channel reports itself unavailable until it is configured, so a
 * deployment cannot half-enable it.
 */
@Injectable()
export class WhatsAppChannel implements DeliveryChannelSender {
  readonly channel: DeliveryChannel = "WHATSAPP";

  private readonly config: AppEnvironment["delivery"]["whatsapp"];

  constructor(config: ConfigService) {
    this.config = config.getOrThrow<AppEnvironment>(APP_CONFIG_KEY).delivery.whatsapp;
  }

  available(): boolean {
    return (
      this.config.phoneNumberId !== "" &&
      this.config.accessToken !== "" &&
      this.config.templateName !== ""
    );
  }

  unavailableReason(): string {
    if (this.available()) return "";

    return (
      "WhatsApp delivery is not configured for this deployment. Set " +
      "WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN and WHATSAPP_TEMPLATE_NAME."
    );
  }

  async send(deliverable: Deliverable): Promise<void> {
    if (deliverable.link === null) {
      // Not a fallback to attaching the document: the phase forbids that,
      // and a channel that quietly did it anyway would be worse than one
      // that fails loudly.
      throw new Error("A WhatsApp delivery needs a link, and none was minted for it.");
    }

    const response = await fetch(
      `${this.config.apiBaseUrl}/${this.config.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: deliverable.destination,
          type: "template",
          template: {
            name: this.config.templateName,
            language: { code: this.config.templateLanguage },
            components: [
              {
                type: "body",
                // Positional, which is what the API takes. The approved
                // template must expect them in this order.
                parameters: [
                  { type: "text", text: deliverable.patientName },
                  { type: "text", text: deliverable.reportNumber },
                  { type: "text", text: deliverable.link },
                ],
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );

    if (response.ok) return;

    // The provider's own message, truncated. It is the only thing that says
    // *why* — a template not approved, a number not opted in, a token
    // expired — and it ends up in `failure_reason` for a human to read.
    const detail = (await response.text().catch(() => "")).slice(0, 500);

    throw new Error(
      `WhatsApp refused the message (${String(response.status)})${detail === "" ? "" : `: ${detail}`}`,
    );
  }
}
