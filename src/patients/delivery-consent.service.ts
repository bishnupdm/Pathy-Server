import { Injectable } from "@nestjs/common";

import { DELIVERY_CHANNELS } from "../database/entities/status.js";
import type { DeliveryChannel } from "../database/entities/status.js";
import { TenantRepositoryFactory } from "../tenant/tenant-scoped.repository.js";
import type { TenantContext } from "../tenant/types/tenant-context.js";
import { PatientDeliveryConsent } from "./entities/patient-delivery-consent.entity.js";
import { Patient } from "./entities/patient.entity.js";

/** One channel's consent, as the API carries it. */
export interface ConsentView {
  channel: DeliveryChannel;
  granted: boolean;
  /** Whether anybody has actually been asked. */
  recorded: boolean;
  recordedBy: string | null;
  updatedAt: Date | null;
}

/**
 * Whether a patient has agreed to be sent their reports a given way
 * (docs/PHASES.md Phase 12.3 — "consent to a channel is recorded against
 * the patient").
 *
 * ## Absent is not the same as refused, and neither is a yes
 *
 * The read answers for **every** channel, with `recorded` saying whether
 * anybody has asked. A screen that showed only stored rows would make "we
 * have never asked about WhatsApp" and "they said no" look identical, and
 * they call for different conversations at the desk.
 *
 * `granted` is false in both cases, though — because the question delivery
 * asks is "may we", and the answer to that is no until somebody says yes.
 *
 * ## It lives with patients, not with reports
 *
 * Consent is a property of the person, given once and standing until they
 * change it. Attaching it to a report would mean asking again for every
 * document, and would leave the answer unavailable at the moment somebody is
 * registering the patient and could simply ask.
 */
@Injectable()
export class DeliveryConsentService {
  constructor(private readonly repositories: TenantRepositoryFactory) {}

  /** Every channel's current answer for one patient. */
  async find(context: TenantContext, patientId: string): Promise<ConsentView[]> {
    // Reading the patient first turns another laboratory's id into a 404
    // rather than a list of "never asked", which would read as an answer.
    await this.repositories.for(Patient, context).assertOwns(patientId);

    const rows = await this.repositories
      .for(PatientDeliveryConsent, context)
      .find({ where: { patientId } });

    return DELIVERY_CHANNELS.map((channel) => {
      const row = rows.find((candidate) => candidate.channel === channel);

      return {
        channel,
        granted: row?.granted ?? false,
        recorded: row !== undefined,
        recordedBy: row?.recordedBy ?? null,
        updatedAt: row?.updatedAt ?? null,
      };
    });
  }

  /**
   * Record the answer.
   *
   * Upserted rather than appended: consent is a **state**, and the useful
   * question is "may we email this person now". Who changed it and when is
   * the audit trail's question (`docs/DATABASE.md` §30), which is why there
   * is no history table here.
   */
  async set(
    context: TenantContext,
    patientId: string,
    channel: DeliveryChannel,
    granted: boolean,
  ): Promise<ConsentView[]> {
    await this.repositories.for(Patient, context).assertOwns(patientId);

    const consents = this.repositories.for(PatientDeliveryConsent, context);
    const existing = await consents.findOne({ where: { patientId, channel } });

    if (existing) {
      await consents.update({ id: existing.id }, { granted, recordedBy: context.userId });
    } else {
      await consents.save({ patientId, channel, granted, recordedBy: context.userId });
    }

    return this.find(context, patientId);
  }
}
