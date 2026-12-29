import { Injectable } from "@nestjs/common";

import { writeLetter } from "../../common/mail/letter.js";
import { MailService } from "../../common/mail/mail.service.js";
import type { DeliveryChannel } from "../../database/entities/status.js";
import type { Deliverable, DeliveryChannelSender } from "./delivery-channel.js";

/**
 * Email, with the PDF attached (docs/PHASES.md Phase 12.3).
 *
 * ## Why this one attaches the document and WhatsApp does not
 *
 * The phase draws the distinction and gives the reason: a forwarded
 * *attachment* is an uncontrolled disclosure of a medical record, so
 * WhatsApp sends a link that expires and is logged. Email is different in
 * practice rather than in principle — a patient's mailbox is where they
 * expect their own records to arrive, and an attachment is what they can
 * keep without depending on a link still resolving. The phase says "the PDF
 * attached" for email and "never the document" for WhatsApp, and this is
 * that instruction followed rather than harmonised.
 *
 * ## Retry is the queue's job, not this class's
 *
 * `nodemailer` has its own retry options and they are deliberately not used:
 * a retry the queue cannot see is a retry nobody can count, and the phase
 * wants a failed send visible. So this throws, and the worker decides
 * whether to try again and when.
 */
@Injectable()
export class EmailChannel implements DeliveryChannelSender {
  readonly channel: DeliveryChannel = "EMAIL";

  constructor(private readonly mail: MailService) {}

  available(): boolean {
    return this.mail.available();
  }

  unavailableReason(): string {
    if (this.available()) return "";

    return "Email delivery is not configured for this deployment. Set SMTP_HOST and SMTP_FROM.";
  }

  async send(deliverable: Deliverable): Promise<void> {
    await this.mail.send({
      to: deliverable.destination,
      subject: `${deliverable.laboratoryName} — report ${deliverable.reportNumber}`,
      // In the laboratory's name throughout: the patient has not heard of us.
      ...writeLetter({
        brand: deliverable.laboratoryName,
        heading: "Your laboratory report",
        name: deliverable.patientName,
        lines: [`Your report ${deliverable.reportNumber} is attached to this email.`],
        after: [
          "If you have questions about these results, please discuss them with the doctor who requested them.",
          deliverable.laboratoryName,
        ],
      }),
      attachments: [
        {
          filename: deliverable.filename,
          content: await deliverable.pdf(),
          contentType: "application/pdf",
        },
      ],
    });
  }
}
