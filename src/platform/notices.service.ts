import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";

import type { TenantContext } from "../tenant/types/tenant-context.js";
import { CURRENT } from "./agreements.service.js";
import type { AnnouncementKind } from "./announcements.service.js";
import { day } from "./billing/charges.service.js";
import type { Stage } from "./billing/plan-view.service.js";

export interface Notice {
  /** The same each time, so that one somebody closed stays closed. */
  id: string;
  kind: AnnouncementKind | "PLAN" | "AGREEMENT" | "CLOSING";
  title: string;
  message: string;
  /** Cannot be closed: it is still true. */
  stays: boolean;
}

/** A trial says it is ending this many days before it does. */
const TRIAL_DAYS = 3;

/**
 * What goes across the top of every page, for whoever is signed in.
 *
 * That new cases are paused is told to everybody, since anybody may be the one
 * trying to add one. What is owed is told to the owner alone.
 */
@Injectable()
export class NoticesService {
  constructor(private readonly dataSource: DataSource) {}

  async read({ tenantId, isOwner }: TenantContext): Promise<Notice[]> {
    const [announcements, [state]] = await Promise.all([
      this.dataSource.query<
        { id: string; kind: AnnouncementKind; title: string; message: string }[]
      >(
        `SELECT "id", "kind", "title", "message" FROM "platform_announcements"
          WHERE "on_screen" AND now() >= "shows_from" AND now() < "shows_until"
            AND ("tenant_id" IS NULL OR "tenant_id" = $1)
          ORDER BY ("kind" = 'MAINTENANCE') DESC, "shows_from" DESC LIMIT 5`,
        [tenantId],
      ),
      this.dataSource.query<
        {
          stage: Stage;
          coveredUntil: Date | null;
          restrictedFrom: Date | null;
          trial: boolean;
          ending: boolean;
          waiting: string[] | null;
          closesAt: Date | null;
        }[]
      >(
        `SELECT b."stage", b."covered_until" AS "coveredUntil",
                b."restricted_from" AS "restrictedFrom", b."plan_id" IS NULL AS "trial",
                b."billing_started_at" IS NOT NULL
                  AND b."covered_until" < now() + make_interval(days => ${String(TRIAL_DAYS)})
                  AS "ending",
                (SELECT array_agg(d."id"::text ORDER BY d."id") FROM "legal_documents" d
                  WHERE ${CURRENT} AND NOT EXISTS (
                    SELECT 1 FROM "legal_acceptances" a
                     WHERE a."document_id" = d."id" AND a."tenant_id" = b."tenant_id")) AS "waiting",
                (SELECT c."closes_at" FROM "laboratory_closures" c
                  WHERE c."tenant_id" = b."tenant_id") AS "closesAt"
           FROM "laboratory_billing" b WHERE b."tenant_id" = $1`,
        [tenantId],
      ),
    ]);

    const notices: Notice[] = announcements.map((one) => ({
      ...one,
      stays: one.kind === "MAINTENANCE",
    }));
    if (!state) return notices;

    const { stage, coveredUntil, restrictedFrom, trial, ending, waiting, closesAt } = state;
    if (closesAt !== null) {
      notices.unshift({
        id: "closing",
        kind: "CLOSING",
        title: `This laboratory closes on ${day(closesAt)}`,
        message: isOwner
          ? "After that nobody can sign in. Download your records first."
          : "After that nobody can sign in.",
        stays: true,
      });
    }
    if (coveredUntil !== null && restrictedFrom !== null) {
      const what = trial ? "trial" : "plan";
      const plan = (title: string, message: string, stays = true): Notice => ({
        id: `plan:${stage}:${coveredUntil.toISOString().slice(0, 10)}`,
        kind: "PLAN",
        title,
        message,
        stays,
      });
      if (stage === "RESTRICTED") {
        notices.unshift(
          plan(
            "New cases are paused",
            `The ${what} ended on ${day(coveredUntil)}. Everything already here still works.` +
              (isOwner ? "" : " Ask the account owner to choose a plan."),
          ),
        );
      } else if (stage === "DUE" && isOwner) {
        notices.push(
          plan(
            `The ${what} has run out`,
            `From ${day(restrictedFrom)}, new cases cannot be added until it is paid.`,
          ),
        );
      } else if (stage === "TRIAL" && ending && isOwner) {
        notices.push(
          plan(
            `The trial ends on ${day(coveredUntil)}`,
            "Choose a plan to carry on without a break.",
            false,
          ),
        );
      }
    }
    if (isOwner && waiting !== null) {
      notices.push({
        id: `agreement:${waiting.join(",")}`,
        kind: "AGREEMENT",
        title: "Please read and accept our agreement",
        message: "The terms, the privacy policy and how we look after your patients' data.",
        stays: true,
      });
    }
    return notices;
  }
}
