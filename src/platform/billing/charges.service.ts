import { randomUUID } from "node:crypto";

import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { AlertsService } from "../../common/alerts/alerts.service.js";
import { ApiErrorCode } from "../../common/http/api-error-code.js";
import type { BillingDetailsDto, SubscriptionDto } from "../dto/billing.dto.js";
import { PlatformLogService } from "../platform-log.service.js";
import type { Actor } from "../platform-log.service.js";
import { rupees } from "./money.js";
import { PAYMENT_PROVIDER } from "./payment-provider.js";
import type { PaymentProvider } from "./payment-provider.js";
import { PlatformEmailsService } from "./platform-emails.service.js";
import { PlatformSettingsService } from "./settings.service.js";

export const CYCLES = ["MONTHLY", "YEARLY"] as const;
export type Cycle = (typeof CYCLES)[number];

/**
 * What choosing a plan would mean for one laboratory.
 *
 * BUY      they have no paid plan running
 * TODAY    a bigger plan: a new period starts at once, less what is unused
 * NEXT     anything else: from their next payment
 * CURRENT  what they have already
 */
export interface Offer {
  planId: string;
  cycle: Cycle;
  price: string;
  credit: string;
  starts: "BUY" | "TODAY" | "NEXT" | "CURRENT";
}

const LINK_DAYS = 7;
/** How long before a plan runs out its next charge is made. */
export const RENEWAL_DAYS = 7;

const length = (cycle: string) =>
  `CASE ${cycle} WHEN 'YEARLY' THEN interval '1 year' ELSE interval '1 month' END`;

/**
 * Every price for one laboratory ($1). The credit is the unused part of what it
 * agreed to pay for this period, and never more than one period.
 */
const OFFERS = `
  SELECT p."id" AS "planId", c."cycle",
         -- What they agreed to, which the price list may have moved on from.
         CASE w."starts" WHEN 'CURRENT' THEN b."price" ELSE c."price" END::text AS "price",
         CASE w."starts" WHEN 'TODAY' THEN u."credit" ELSE 0.00 END::text AS "credit",
         w."starts"
    FROM "laboratory_billing" b
    CROSS JOIN "plans" p
    CROSS JOIN LATERAL (VALUES ('MONTHLY', p."monthly_price", 1),
                               ('YEARLY', p."yearly_price", 12)) AS c("cycle", "price", "months")
    CROSS JOIN LATERAL (
      SELECT CASE WHEN b."plan_id" IS NULL OR b."covered_until" <= now() THEN 0.00
                  ELSE least(b."price", round(b."price"
                         * extract(epoch FROM b."covered_until" - now())
                         / extract(epoch FROM now() + ${length(`b."billing_cycle"`)} - now()), 2))
             END AS "credit"
    ) u
    CROSS JOIN LATERAL (
      SELECT CASE
               -- A free one that has run out has nothing to renew.
               WHEN p."id" = b."plan_id" AND c."cycle" = b."billing_cycle"
                AND (b."price" > 0 OR b."covered_until" > now()) THEN 'CURRENT'
               WHEN b."plan_id" IS NULL OR b."covered_until" <= now() THEN 'BUY'
               WHEN p."id" <> b."plan_id" AND b."price" > 0 AND c."price" > u."credit"
                AND c."price" / c."months"
                  > b."price" / CASE b."billing_cycle" WHEN 'YEARLY' THEN 12 ELSE 1 END THEN 'TODAY'
               ELSE 'NEXT'
             END AS "starts"
    ) w
   WHERE b."tenant_id" = $1 AND (c."price" IS NOT NULL OR w."starts" = 'CURRENT')
     AND (p."id" = b."plan_id" OR (p."status" = 'ACTIVE' AND (p."is_public" OR $2)))
   ORDER BY p."position", p."monthly_price", p."name", c."months"`;

/** The columns of a charge that say who sells and who buys, now. */
const PARTIES = `CASE WHEN g."seller_gstin" IS NULL THEN 0 ELSE g."tax_rate" END,
  g."seller_name", g."seller_address", g."seller_gstin", g."sac_code",
  d."name", d."address", d."state_code", d."gstin"`;
const INTO = `
  INSERT INTO "platform_invoices"
    ("tenant_id", "plan_id", "plan_name", "billing_cycle", "max_branches", "max_cases_per_month",
     "reports_included", "starts_when_paid", "price", "credit",
     "tax_rate", "seller_name", "seller_address", "seller_gstin", "sac_code",
     "buyer_name", "buyer_address", "buyer_state_code", "buyer_gstin", "due_at")`;

/** A new agreement replaces the old one whole. */
const REPLACE = `
  ON CONFLICT ("tenant_id") DO UPDATE
    SET "plan_id" = excluded."plan_id", "billing_cycle" = excluded."billing_cycle",
        "price" = excluded."price", "max_branches" = excluded."max_branches",
        "max_cases_per_month" = excluded."max_cases_per_month",
        "paid_until" = excluded."paid_until", "next_plan_id" = NULL,
        "next_billing_cycle" = NULL, "cancelled_at" = NULL, "updated_at" = now()`;

/**
 * What laboratories are charged (docs/SAAS_PLAN.md §5).
 *
 * Choosing a plan makes a charge and changes nothing else. **Money arriving is
 * the only thing that starts, changes or extends a plan**, and all of it goes
 * through `settle`. No amount is ever worked out here: PostgreSQL does it.
 */
@Injectable()
export class ChargesService {
  private readonly logger = new Logger(ChargesService.name);
  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: PlatformSettingsService,
    private readonly emails: PlatformEmailsService,
    private readonly log: PlatformLogService,
    private readonly alerts: AlertsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  offers(tenantId: string, hidden = false, manager = this.dataSource.manager): Promise<Offer[]> {
    return manager.query<Offer[]>(OFFERS, [tenantId, hidden]);
  }

  // ---------------------------------------------------------- choosing a plan

  /** `hidden` lets an operator sell a plan the price page does not show. */
  async choose(
    actor: Actor,
    tenantId: string,
    planId: string,
    cycle: Cycle,
    hidden = false,
  ): Promise<void> {
    const stale = await this.dataSource.transaction(async (manager) => {
      await this.lock(manager, tenantId);
      const { billingStartedAt } = await this.settings.read(manager);
      if (billingStartedAt === null) throw conflict("Plans are not on sale yet.");
      const known = await manager.query<unknown[]>(
        `SELECT 1 FROM "billing_details" WHERE "tenant_id" = $1`,
        [tenantId],
      );
      if (known.length === 0) throw conflict("Say who the invoice is for first.");

      const offer = (await this.offers(tenantId, hidden, manager)).find(
        (one) => one.planId === planId && one.cycle === cycle,
      );
      if (!offer) {
        throw new NotFoundException({
          code: ApiErrorCode.NOT_FOUND,
          message: "That plan is no longer offered.",
        });
      }

      const links = await this.voidDue(manager, tenantId);
      if (offer.starts === "CURRENT" || offer.starts === "NEXT") {
        const next = offer.starts === "NEXT";
        await manager.query(
          `UPDATE "subscriptions" SET "cancelled_at" = NULL, "next_plan_id" = $2,
                  "next_billing_cycle" = $3, "updated_at" = now() WHERE "tenant_id" = $1`,
          [tenantId, next ? planId : null, next ? cycle : null],
        );
        await this.raiseRenewals(manager, tenantId);
      } else {
        await manager.query(
          `${INTO}
           SELECT $1, p."id", p."name", $3::varchar, p."max_branches", p."max_cases_per_month",
                  p."reports_included", $4, $5, $6, ${PARTIES},
                  -- What is unused is worth less each day, so an upgrade does not wait.
                  CASE WHEN $4 THEN least(b."covered_until",
                                          now() + make_interval(days => ${String(RENEWAL_DAYS)}))
                       ELSE greatest(b."covered_until", now()) END
             FROM "plans" p CROSS JOIN "platform_settings" g
             JOIN "billing_details" d ON d."tenant_id" = $1
             JOIN "laboratory_billing" b ON b."tenant_id" = $1
            WHERE p."id" = $2`,
          [tenantId, planId, cycle, offer.starts === "TODAY", offer.price, offer.credit],
        );
      }
      await this.log.record(manager, actor, "plan.chosen", {
        ...(await this.about(manager, tenantId)),
        detail: `${await this.planName(manager, planId)}, ${cycle.toLowerCase()}`,
      });
      return links;
    });
    await this.cancelLinks(stale);
  }

  /**
   * It runs to the day already paid for, and is not charged again. Before
   * anything was paid, it gives up the plan they had chosen.
   */
  async cancel(actor: Actor, tenantId: string): Promise<void> {
    const stale = await this.dataSource.transaction(async (manager) => {
      await this.lock(manager, tenantId);
      const due = await manager.query<unknown[]>(
        `SELECT 1 FROM "platform_invoices" WHERE "tenant_id" = $1 AND "status" = 'DUE'`,
        [tenantId],
      );
      const [rows] = await manager.query<[unknown[], number]>(
        `UPDATE "subscriptions" SET "cancelled_at" = now(), "next_plan_id" = NULL,
                "next_billing_cycle" = NULL, "updated_at" = now()
          WHERE "tenant_id" = $1 AND "cancelled_at" IS NULL RETURNING "tenant_id"`,
        [tenantId],
      );
      if (rows.length + due.length === 0) throw conflict("There is no plan to cancel.");
      await this.log.record(manager, actor, "plan.cancelled", await this.about(manager, tenantId));
      return this.voidDue(manager, tenantId);
    });
    await this.cancelLinks(stale);
  }

  /** For a laboratory that has closed. Returns the pages to `cancelLinks`. */
  async stopFor(manager: EntityManager, tenantId: string): Promise<string[]> {
    await manager.query(
      `UPDATE "subscriptions" SET "cancelled_at" = coalesce("cancelled_at", now()),
              "next_plan_id" = NULL, "next_billing_cycle" = NULL, "updated_at" = now()
        WHERE "tenant_id" = $1`,
      [tenantId],
    );
    return this.voidDue(manager, tenantId);
  }

  /** Also puts right a charge nobody has paid yet. */
  async saveDetails(actor: Actor, tenantId: string, dto: BillingDetailsDto): Promise<void> {
    const values = [tenantId, dto.name, dto.address, dto.stateCode, dto.gstin];
    const stale = await this.dataSource.transaction(async (manager) => {
      await this.lock(manager, tenantId);
      await manager.query(
        `INSERT INTO "billing_details" ("tenant_id", "name", "address", "state_code", "gstin")
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ("tenant_id") DO UPDATE
           SET "name" = excluded."name", "address" = excluded."address",
               "state_code" = excluded."state_code", "gstin" = excluded."gstin",
               "updated_at" = now()`,
        values,
      );
      await manager.query(
        `UPDATE "platform_invoices" SET "buyer_name" = $2, "buyer_address" = $3,
                "buyer_state_code" = $4, "buyer_gstin" = $5
          WHERE "tenant_id" = $1 AND "status" = 'DUE'`,
        values,
      );
      await this.log.record(manager, actor, "details.saved", await this.about(manager, tenantId));
      // The tax can come out a paisa different, and a page shows one amount.
      return this.retireLinks(manager, tenantId);
    });
    await this.cancelLinks(stale);
  }

  // ----------------------------------------------------------------- renewals

  /**
   * The next charge for every plan about to run out, or for one laboratory's.
   * On the terms it agreed to, unless it chose another plan.
   */
  async raiseRenewals(
    manager: EntityManager = this.dataSource.manager,
    tenantId: string | null = null,
  ): Promise<void> {
    await manager.query(
      `${INTO}
         SELECT s."tenant_id", p."id", p."name",
                CASE WHEN n."id" IS NULL THEN s."billing_cycle" ELSE s."next_billing_cycle" END,
                CASE WHEN n."id" IS NULL THEN s."max_branches" ELSE n."max_branches" END,
                CASE WHEN n."id" IS NULL THEN s."max_cases_per_month"
                     ELSE n."max_cases_per_month" END,
                CASE WHEN n."id" IS NULL THEN t."reports_included" ELSE n."reports_included" END,
                false, coalesce(n."price", s."price"), 0, ${PARTIES}, b."covered_until"
           FROM "subscriptions" s
           JOIN "tenants" t ON t."id" = s."tenant_id" AND t."status" = 'ACTIVE'
           JOIN "laboratory_billing" b ON b."tenant_id" = s."tenant_id"
           JOIN "billing_details" d ON d."tenant_id" = s."tenant_id"
           CROSS JOIN "platform_settings" g
           LEFT JOIN LATERAL (
             SELECT x.*, CASE s."next_billing_cycle" WHEN 'YEARLY' THEN x."yearly_price"
                                                     ELSE x."monthly_price" END AS "price"
               FROM "plans" x WHERE x."id" = s."next_plan_id"
           ) n ON n."price" IS NOT NULL
           JOIN "plans" p ON p."id" = coalesce(n."id", s."plan_id")
          WHERE s."cancelled_at" IS NULL AND coalesce(n."price", s."price") > 0
            AND g."billing_started_at" IS NOT NULL
            AND s."paid_until" <= now() + make_interval(days => ${String(RENEWAL_DAYS)})
            AND ($1::uuid IS NULL OR s."tenant_id" = $1)
            -- One that is choosing or cancelling at this moment waits an hour.
            FOR UPDATE OF t, s SKIP LOCKED
         ON CONFLICT DO NOTHING`,
      [tenantId],
    );
  }

  /** An upgrade nobody paid for is given up, so that the plan they have can renew. */
  async dropUnpaidUpgrades(): Promise<void> {
    const late = `"status" = 'DUE' AND "starts_when_paid" AND "due_at" <= now()`;
    const rows = await this.dataSource.query<{ tenant_id: string }[]>(
      `SELECT "tenant_id" FROM "platform_invoices" WHERE ${late}`,
    );
    for (const { tenant_id: tenantId } of rows) {
      const links = await this.dataSource.transaction(async (manager) => {
        await this.lock(manager, tenantId);
        const still = await manager.query<unknown[]>(
          `SELECT 1 FROM "platform_invoices" WHERE "tenant_id" = $1 AND ${late}`,
          [tenantId],
        );
        return still.length === 0 ? [] : this.voidDue(manager, tenantId);
      });
      await this.cancelLinks(links);
    }
  }

  // ------------------------------------------------------------------ paying

  /** The page to pay on. The same one while it still works. */
  async paymentPage(tenantId: string, payer: { name: string; email: string }): Promise<string> {
    if (!this.provider.available()) {
      const { sellerEmail, sellerPhone } = await this.settings.read();
      throw new ServiceUnavailableException({
        code: ApiErrorCode.SERVICE_UNAVAILABLE,
        message:
          "Paying online is not set up yet. To pay another way, contact " +
          `${[sellerEmail, sellerPhone].filter(Boolean).join(" or ") || "us"}.`,
      });
    }
    const [due] = await this.dataSource.query<
      { id: string; total: string; plan: string; code: string; url: string | null }[]
    >(
      `SELECT i."id", i."total", i."plan_name" AS "plan", t."code",
              (SELECT l."url" FROM "platform_payment_links" l
                WHERE l."invoice_id" = i."id" AND l."expires_at" > now() + interval '15 minutes'
                ORDER BY l."created_at" DESC LIMIT 1) AS "url"
         FROM "platform_invoices" i JOIN "tenants" t ON t."id" = i."tenant_id"
        WHERE i."tenant_id" = $1 AND i."status" = 'DUE'`,
      [tenantId],
    );
    if (!due) throw conflict("There is nothing to pay.");
    if (due.url !== null) return due.url;

    const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
    const link = await this.provider
      .createLink({
        reference: randomUUID(),
        total: due.total,
        description: `${due.plan} plan, Lab ID ${due.code}`,
        payer,
        returnTo: `${this.settings.page("plan")}?paid=1`,
        expiresAt,
      })
      .catch((error: unknown) => {
        this.logger.error(`No payment page could be made: ${wordsOf(error)}`);
        throw new ServiceUnavailableException({
          code: ApiErrorCode.SERVICE_UNAVAILABLE,
          message: "The payment page could not be opened. Try again in a few minutes.",
        });
      });
    await this.dataSource.query(
      `INSERT INTO "platform_payment_links" ("id", "invoice_id", "url", "expires_at")
       VALUES ($1, $2, $3, $4)`,
      [link.id, due.id, link.url, expiresAt],
    );
    return link.url;
  }

  /** The provider says a page was paid. Not every page is one of ours. */
  async paidThrough(linkId: string, paymentId: string): Promise<void> {
    const [link] = await this.dataSource.query<{ invoice_id: string }[]>(
      `SELECT "invoice_id" FROM "platform_payment_links" WHERE "id" = $1`,
      [linkId],
    );
    if (link) await this.settle(link.invoice_id, "ONLINE", paymentId);
  }

  /**
   * Asks the provider about every page that may have been paid, in case its
   * message never reached this server.
   */
  async checkLinks(tenantId: string | null = null): Promise<void> {
    if (!this.provider.available()) return;
    const links = await this.dataSource.query<{ id: string }[]>(
      `SELECT l."id" FROM "platform_payment_links" l
         JOIN "platform_invoices" i ON i."id" = l."invoice_id"
        WHERE i."status" <> 'PAID' AND l."expires_at" > now() - interval '2 days'
          AND ($1::uuid IS NULL OR i."tenant_id" = $1)
        -- In no order, so that however many there are none is always left out.
        ORDER BY random() LIMIT 200`,
      [tenantId],
    );
    for (const { id } of links) {
      try {
        const paymentId = await this.provider.paymentFor(id);
        if (paymentId !== null) await this.paidThrough(id, paymentId);
      } catch (error) {
        this.logger.warn(`A payment page could not be checked: ${wordsOf(error)}`);
      }
    }
  }

  /** Paid some other way: a bank transfer, a cheque. */
  async markPaid(actor: Actor, invoiceId: string, reference: string): Promise<void> {
    if (!(await this.settle(invoiceId, "BY_HAND", reference, actor))) {
      throw conflict("This is already paid. Reload the list.");
    }
  }

  /**
   * Money has arrived for a charge. False when it was paid before.
   *
   * A charge given up on is honoured too: they paid for it, so they get it.
   */
  private async settle(
    invoiceId: string,
    how: "ONLINE" | "BY_HAND",
    reference: string,
    actor: Actor = { operatorId: null, name: "Online payment", ipAddress: null },
  ): Promise<boolean> {
    const done = await this.dataSource.transaction(async (manager) => {
      const [found] = await manager.query<{ tenant_id: string }[]>(
        `SELECT "tenant_id" FROM "platform_invoices" WHERE "id" = $1`,
        [invoiceId],
      );
      if (!found) throw noCharge();
      const tenantId = found.tenant_id;
      // One payment at a time for a laboratory: each starts where the last ends.
      await this.lock(manager, tenantId);
      const [before] = await manager.query<{ status: string; payment_reference: string | null }[]>(
        `SELECT "status", "payment_reference" FROM "platform_invoices" WHERE "id" = $1`,
        [invoiceId],
      );
      const about = await this.about(manager, tenantId);
      if (before?.status === "PAID") {
        return { again: before.payment_reference !== reference, ...about, links: [] };
      }

      await manager.query(
        `UPDATE "platform_invoices" i
            SET "status" = 'PAID', "number" = $2, "paid_at" = now(), "paid_how" = $3,
                "payment_reference" = $4, "recorded_by" = $5, "voided_at" = NULL,
                "period_starts_at" = x."starts",
                "period_ends_at" = x."starts" + ${length(`i."billing_cycle"`)}
           FROM (SELECT v."id",
                        CASE WHEN v."starts_when_paid" OR b."stage" IN ('NONE', 'RESTRICTED')
                             THEN now() ELSE b."covered_until" END AS "starts"
                   FROM "platform_invoices" v
                   JOIN "laboratory_billing" b ON b."tenant_id" = v."tenant_id"
                  WHERE v."id" = $1) x
          WHERE i."id" = x."id"`,
        [invoiceId, await this.nextNumber(manager), how, reference, actor.operatorId],
      );
      await manager.query(
        `INSERT INTO "subscriptions" ("tenant_id", "plan_id", "billing_cycle", "price",
                                      "max_branches", "max_cases_per_month", "paid_until")
         SELECT "tenant_id", "plan_id", "billing_cycle", "price", "max_branches",
                "max_cases_per_month", "period_ends_at"
           FROM "platform_invoices" WHERE "id" = $1
         ${REPLACE}`,
        [invoiceId],
      );
      await manager.query(
        `UPDATE "tenants" t SET "reports_included" = i."reports_included", "updated_at" = now()
           FROM "platform_invoices" i WHERE i."id" = $1 AND t."id" = i."tenant_id"`,
        [invoiceId],
      );
      const links = [
        ...(await this.retireLinks(manager, tenantId)),
        ...(await this.voidDue(manager, tenantId)),
      ];

      const [paid] = await manager.query<
        { number: string; total: string; plan_name: string; period_ends_at: Date }[]
      >(
        `SELECT "number", "total", "plan_name", "period_ends_at"
           FROM "platform_invoices" WHERE "id" = $1`,
        [invoiceId],
      );
      await this.log.record(manager, actor, "invoice.paid", {
        ...about,
        detail: `${paid?.number ?? ""}, ${rupees(paid?.total ?? "0")}, ${reference}`,
      });
      const owner = await this.owner(manager, tenantId);
      if (owner && paid) {
        await this.emails.queue(manager, {
          about: `paid:${invoiceId}`,
          tenantId,
          to: owner.email,
          subject: `Payment received for ${about.subject}`,
          letter: {
            name: owner.name,
            lines: [
              `Thank you. We have received ${rupees(paid.total)} for ${about.subject}.`,
              `The ${paid.plan_name} plan now runs to ${day(paid.period_ends_at)}.`,
              `Your invoice is ${paid.number}.`,
            ],
            action: { label: "See your invoice", url: this.settings.page("plan") },
          },
        });
      }
      // The first payment for a charge, whatever state it had been left in.
      return { again: null, ...about, links };
    });

    await this.cancelLinks(done.links);
    if (done.again === null) return true;
    if (done.again && how === "ONLINE") {
      // The one thing here a person has to put right.
      this.logger.error(`Paid twice: ${done.subject}, second payment ${reference}`);
      this.alerts.raise(`${done.subject} paid twice`, [
        `${done.subject} paid the same charge twice. Refund the second payment.`,
        `Second payment: ${reference}`,
      ]);
    }
    return false;
  }

  // --------------------------------------------------------------- operators

  /** Given up on. Only a charge nobody has paid. */
  async void(actor: Actor, invoiceId: string): Promise<void> {
    const stale = await this.dataSource.transaction(async (manager) => {
      const [found] = await manager.query<{ tenant_id: string }[]>(
        `SELECT "tenant_id" FROM "platform_invoices" WHERE "id" = $1 AND "status" = 'DUE'`,
        [invoiceId],
      );
      if (!found) throw conflict("Only a charge that is still waiting can be cancelled.");
      await this.lock(manager, found.tenant_id);
      await this.log.record(
        manager,
        actor,
        "invoice.void",
        await this.about(manager, found.tenant_id),
      );
      return this.voidDue(manager, found.tenant_id);
    });
    await this.cancelLinks(stale);
  }

  /**
   * An agreement made outside the price list: more time, a special price, a
   * laboratory that pays nothing. Nothing is charged for it.
   */
  async agree(actor: Actor, tenantId: string, dto: SubscriptionDto): Promise<void> {
    const stale = await this.dataSource.transaction(async (manager) => {
      await this.lock(manager, tenantId);
      const name = await this.planName(manager, dto.planId);
      await manager.query(
        `INSERT INTO "subscriptions" ("tenant_id", "plan_id", "billing_cycle", "price",
                                      "max_branches", "max_cases_per_month", "paid_until")
         VALUES ($1, $2, $3, $4, $5, $6,
                 -- To the end of that day.
                 ($7::date + time '23:59:59') AT TIME ZONE 'Asia/Kolkata')
         ${REPLACE}`,
        [
          tenantId,
          dto.planId,
          dto.cycle,
          dto.price,
          dto.maxBranches,
          dto.maxCasesPerMonth,
          dto.paidUntil,
        ],
      );
      await manager.query(
        `UPDATE "tenants" SET "reports_included" = $2, "updated_at" = now() WHERE "id" = $1`,
        [tenantId, dto.reportsIncluded],
      );
      await this.log.record(manager, actor, "subscription.set", {
        ...(await this.about(manager, tenantId)),
        detail: `${name}, ${rupees(dto.price)} ${dto.cycle.toLowerCase()}, to ${day(new Date(dto.paidUntil))}`,
      });
      return this.voidDue(manager, tenantId);
    });
    await this.cancelLinks(stale);
  }

  // ----------------------------------------------------------------- helpers

  private async lock(manager: EntityManager, tenantId: string): Promise<void> {
    const rows = await manager.query<unknown[]>(
      `SELECT 1 FROM "tenants" WHERE "id" = $1 AND "status" <> 'MASTER' FOR UPDATE`,
      [tenantId],
    );
    if (rows.length === 0) {
      throw new NotFoundException({
        code: ApiErrorCode.NOT_FOUND,
        message: "No such laboratory.",
      });
    }
  }

  private async about(
    manager: EntityManager,
    tenantId: string,
  ): Promise<{ tenantId: string; subject: string }> {
    const [row] = await manager.query<{ name: string }[]>(
      `SELECT "name" FROM "tenants" WHERE "id" = $1`,
      [tenantId],
    );
    return { tenantId, subject: row?.name ?? "" };
  }

  async owner(
    manager: EntityManager,
    tenantId: string,
  ): Promise<{ name: string; email: string } | undefined> {
    const [row] = await manager.query<{ name: string; email: string }[]>(
      `SELECT u."name", u."email" FROM "tenant_memberships" m JOIN "users" u ON u."id" = m."user_id"
        WHERE m."tenant_id" = $1 AND m."is_owner"`,
      [tenantId],
    );
    return row;
  }

  private async planName(manager: EntityManager, planId: string): Promise<string> {
    const [row] = await manager.query<{ name: string }[]>(
      `SELECT "name" FROM "plans" WHERE "id" = $1`,
      [planId],
    );
    if (!row) {
      throw new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such plan." });
    }
    return row.name;
  }

  /** "INV/26-27/000001": one series for each year from April, with no gaps. */
  private async nextNumber(manager: EntityManager): Promise<string> {
    const [row] = await manager.query<{ number: string }[]>(
      `WITH d AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata') - interval '3 months' AS "at"),
            c AS (INSERT INTO "platform_invoice_counters" AS k ("financial_year", "last_number")
                  SELECT to_char("at", 'YY') || '-' || to_char("at" + interval '1 year', 'YY'), 1
                    FROM d
                  ON CONFLICT ("financial_year") DO UPDATE SET "last_number" = k."last_number" + 1
                  RETURNING "financial_year", "last_number")
       SELECT concat_ws('/', nullif(s."invoice_prefix", ''), c."financial_year",
                        lpad(c."last_number"::text, 6, '0')) AS "number"
         FROM c CROSS JOIN "platform_settings" s`,
    );
    if (!row) throw new Error("No invoice number.");
    return row.number;
  }

  /** Returns the payment pages that must stop working. */
  private async voidDue(manager: EntityManager, tenantId: string): Promise<string[]> {
    const links = await this.retireLinks(manager, tenantId);
    await manager.query(
      `UPDATE "platform_invoices" SET "status" = 'VOID', "voided_at" = now()
        WHERE "tenant_id" = $1 AND "status" = 'DUE'`,
      [tenantId],
    );
    return links;
  }

  private async retireLinks(manager: EntityManager, tenantId: string): Promise<string[]> {
    const [rows] = await manager.query<[{ id: string }[], number]>(
      `UPDATE "platform_payment_links" l SET "expires_at" = now()
         FROM "platform_invoices" i
        WHERE i."id" = l."invoice_id" AND i."tenant_id" = $1 AND l."expires_at" > now()
        RETURNING l."id"`,
      [tenantId],
    );
    return rows.map((row) => row.id);
  }

  /** A courtesy: money sent through one that still opened would be honoured. */
  async cancelLinks(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      await this.provider.cancelLink(id).catch((error: unknown) => {
        this.logger.warn(`A payment page was not cancelled: ${wordsOf(error)}`);
      });
    }
  }
}

const DAY = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "Asia/Kolkata" });
export const day = (date: Date): string => DAY.format(date);
const wordsOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
const conflict = (message: string) =>
  new ConflictException({ code: ApiErrorCode.CONFLICT, message });
const noCharge = () =>
  new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such charge." });
