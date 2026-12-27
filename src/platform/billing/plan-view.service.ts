import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { THIS_MONTH } from "../../common/features/plan-limits.service.js";
import { ChargesService } from "./charges.service.js";
import type { Cycle, Offer } from "./charges.service.js";
import { STATES } from "./gst.js";
import { PlatformInvoicesService } from "./invoices.service.js";
import type { PlatformInvoice } from "./invoices.service.js";
import { PAYMENT_PROVIDER } from "./payment-provider.js";
import type { PaymentProvider } from "./payment-provider.js";
import { PLAN } from "./plans.service.js";
import type { Plan } from "./plans.service.js";
import { PlatformSettingsService } from "./settings.service.js";

/** Where a laboratory stands with paying. The `laboratory_billing` view decides. */
export const STAGES = ["NONE", "TRIAL", "ACTIVE", "DUE", "RESTRICTED"] as const;
export type Stage = (typeof STAGES)[number];

export interface PlanView {
  stage: Stage;
  coveredUntil: Date | null;
  restrictedFrom: Date | null;
  cancelled: boolean;
  /** What it agreed to. Null on a trial, or before plans existed. */
  plan: {
    id: string;
    name: string;
    cycle: Cycle;
    price: string;
    maxBranches: number | null;
    maxCasesPerMonth: number | null;
  } | null;
  /** The plan it moves to at its next payment. */
  next: { name: string; cycle: Cycle } | null;
  reportsIncluded: boolean;
  usage: { branches: number; casesThisMonth: number };
  details: { name: string; address: string; stateCode: string; gstin: string | null } | null;
  onSale: boolean;
  payOnline: boolean;
  /** Prices are before this. Null when the seller charges none. */
  taxRate: string | null;
  plans: (Plan & { offers: Omit<Offer, "planId">[] })[];
  /** The one to pay first, then those paid. */
  invoices: PlatformInvoice[];
  seller: { name: string; email: string; phone: string };
  states: Readonly<Record<string, string>>;
}

/** Everything the plan page shows, for its owner or for an operator. */
@Injectable()
export class PlanViewService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly charges: ChargesService,
    private readonly invoices: PlatformInvoicesService,
    private readonly settings: PlatformSettingsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  /** `hidden` includes plans the price page does not show. */
  async read(tenantId: string, hidden = false): Promise<PlanView> {
    const [[state], [details], offers, plans, invoices, settings] = await Promise.all([
      this.dataSource.query<
        (Pick<PlanView, "stage" | "coveredUntil" | "restrictedFrom" | "reportsIncluded"> &
          NonNullable<PlanView["plan"]> & {
            cancelledAt: Date | null;
            nextName: string | null;
            nextCycle: Cycle | null;
            branches: number;
            casesThisMonth: number;
          })[]
      >(
        `SELECT b."stage", b."covered_until" AS "coveredUntil",
                b."restricted_from" AS "restrictedFrom", b."cancelled_at" AS "cancelledAt",
                t."reports_included" AS "reportsIncluded",
                p."id", p."name", b."billing_cycle" AS "cycle", b."price",
                b."max_branches" AS "maxBranches", b."max_cases_per_month" AS "maxCasesPerMonth",
                n."name" AS "nextName", b."next_billing_cycle" AS "nextCycle",
                (SELECT count(*)::int FROM "branches" x
                  WHERE x."tenant_id" = t."id" AND x."status" = 'ACTIVE') AS "branches",
                (SELECT count(*)::int FROM "orders" o
                  WHERE o."tenant_id" = t."id" AND o."status" <> 'CANCELLED'
                    AND o."created_at" >= ${THIS_MONTH}) AS "casesThisMonth"
           FROM "laboratory_billing" b JOIN "tenants" t ON t."id" = b."tenant_id"
           LEFT JOIN "plans" p ON p."id" = b."plan_id"
           LEFT JOIN "plans" n ON n."id" = b."next_plan_id"
          WHERE t."id" = $1`,
        [tenantId],
      ),
      this.dataSource.query<NonNullable<PlanView["details"]>[]>(
        `SELECT "name", "address", "state_code" AS "stateCode", "gstin"
           FROM "billing_details" WHERE "tenant_id" = $1`,
        [tenantId],
      ),
      this.charges.offers(tenantId, hidden),
      this.dataSource.query<Plan[]>(
        `SELECT ${PLAN} FROM "plans" p ORDER BY p."position", p."monthly_price", p."name"`,
      ),
      this.invoices.forLaboratory(tenantId),
      this.settings.read(),
    ]);
    if (!state) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such laboratory." });
    }
    const { id, name, cycle, price, maxBranches, maxCasesPerMonth } = state;
    return {
      stage: state.stage,
      coveredUntil: state.coveredUntil,
      restrictedFrom: state.restrictedFrom,
      cancelled: state.cancelledAt !== null,
      plan: id ? { id, name, cycle, price, maxBranches, maxCasesPerMonth } : null,
      next:
        state.nextName && state.nextCycle ? { name: state.nextName, cycle: state.nextCycle } : null,
      reportsIncluded: state.reportsIncluded,
      usage: { branches: state.branches, casesThisMonth: state.casesThisMonth },
      details: details ?? null,
      onSale: settings.billingStartedAt !== null,
      payOnline: this.provider.available(),
      taxRate: settings.sellerGstin === null ? null : settings.taxRate,
      plans: plans.flatMap((plan) => {
        const mine = offers
          .filter((offer) => offer.planId === plan.id)
          .map(({ planId: _, ...offer }) => offer);
        return mine.length === 0 ? [] : [{ ...plan, offers: mine }];
      }),
      invoices,
      seller: {
        name: settings.sellerName,
        email: settings.sellerEmail,
        phone: settings.sellerPhone,
      },
      states: STATES,
    };
  }
}
