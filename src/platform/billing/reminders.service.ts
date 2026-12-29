import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

import { day } from "./charges.service.js";
import { rupees } from "./money.js";
import { PlatformEmailsService } from "./platform-emails.service.js";
import { PlatformSettingsService } from "./settings.service.js";

interface Lapsing {
  id: string;
  name: string;
  ownerName: string;
  email: string;
  stage: "TRIAL" | "ACTIVE" | "DUE" | "RESTRICTED";
  trial: boolean;
  cancelled: boolean;
  coveredUntil: Date;
  restrictedFrom: Date;
  due: string | null;
  days: number;
}

/** Days from the date a plan or a trial runs out: before it, and after. */
const TRIAL_STEPS = [-3, 0];
const PLAN_STEPS = [-7, -1, 0, 3];

/**
 * Tells an owner what is about to happen, before it does (docs/SAAS_PLAN.md §5).
 *
 * Only the latest step they have reached is sent, so a server that was off for
 * a week sends one email and not four.
 */
@Injectable()
export class RemindersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly emails: PlatformEmailsService,
    private readonly settings: PlatformSettingsService,
  ) {}

  async queue(): Promise<void> {
    const labs = await this.dataSource.query<Lapsing[]>(
      `SELECT t."id", t."name", u."name" AS "ownerName", u."email", b."stage",
              b."plan_id" IS NULL AS "trial", b."cancelled_at" IS NOT NULL AS "cancelled",
              b."covered_until" AS "coveredUntil", b."restricted_from" AS "restrictedFrom",
              i."total" AS "due",
              floor(extract(epoch FROM now() - b."covered_until") / 86400)::int AS "days"
         FROM "laboratory_billing" b
         JOIN "tenants" t ON t."id" = b."tenant_id" AND t."status" = 'ACTIVE'
         JOIN "tenant_memberships" m ON m."tenant_id" = t."id" AND m."is_owner"
         JOIN "users" u ON u."id" = m."user_id"
         LEFT JOIN "platform_invoices" i ON i."tenant_id" = t."id" AND i."status" = 'DUE'
        WHERE b."billing_started_at" IS NOT NULL
          AND b."covered_until" BETWEEN now() - interval '90 days' AND now() + interval '7 days'`,
    );
    for (const lab of labs) {
      const steps = lab.trial ? TRIAL_STEPS : PLAN_STEPS;
      const step =
        lab.stage === "RESTRICTED"
          ? "stopped"
          : lab.cancelled
            ? undefined
            : steps.filter((at) => lab.days >= at).at(-1);
      if (step === undefined) continue;

      const { subject, lines } = this.words(lab, step);
      await this.emails.queue(this.dataSource.manager, {
        about: `cover:${lab.id}:${lab.coveredUntil.toISOString().slice(0, 10)}:${String(step)}`,
        tenantId: lab.id,
        to: lab.email,
        subject,
        letter: {
          name: lab.ownerName,
          lines,
          action: {
            label: lab.due === null ? "Choose a plan" : `Pay ${rupees(lab.due)}`,
            url: this.settings.page("plan"),
          },
        },
      });
    }
  }

  private words(lab: Lapsing, step: number | "stopped"): { subject: string; lines: string[] } {
    const what = lab.trial ? "trial" : "plan";
    const last = day(lab.coveredUntil);
    if (step === "stopped") {
      return {
        subject: `New cases are paused at ${lab.name}`,
        lines: [
          `The ${what} for ${lab.name} ended on ${last}, so new cases cannot be added.`,
          "Everything already there still works: results, reports, bills and your records.",
        ],
      };
    }
    if (step < 0) {
      return {
        subject: `The ${what} for ${lab.name} ${lab.due === null ? "ends" : "renews"} on ${last}`,
        lines: [`The ${what} for ${lab.name} runs to ${last}.`],
      };
    }
    return {
      subject: `${step === 0 ? "Today" : "Reminder"}: the ${what} for ${lab.name} has run out`,
      lines: [
        `The ${what} for ${lab.name} ran to ${last}. Everything still works for now.`,
        `From ${day(lab.restrictedFrom)}, new cases cannot be added until it is paid.`,
      ],
    };
  }
}
