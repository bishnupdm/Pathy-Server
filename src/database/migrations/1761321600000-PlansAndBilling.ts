import type { MigrationInterface, QueryRunner } from "typeorm";

/** Halves for the two taxes inside one state, or the whole across two. */
const SAME_STATE = `left("seller_gstin", 2) = "buyer_state_code"`;
const HALF = `round(("price" - "credit") * "tax_rate" / 200, 2)`;
const WHOLE = `round(("price" - "credit") * "tax_rate" / 100, 2)`;

/**
 * Charging laboratories (docs/SAAS_PLAN.md §5, docs/DATABASE.md §52).
 *
 * Changes nothing by itself: no laboratory has a plan until one is chosen, and
 * no trial lapses until an operator starts billing.
 */
export class PlansAndBilling1761321600000 implements MigrationInterface {
  name = "PlansAndBilling1761321600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "platform_settings" (
        "one_row"            boolean      NOT NULL DEFAULT true,
        "seller_name"        varchar(200) NOT NULL DEFAULT '',
        "seller_address"     varchar(500) NOT NULL DEFAULT '',
        "seller_email"       varchar(255) NOT NULL DEFAULT '',
        "seller_phone"       varchar(30)  NOT NULL DEFAULT '',
        "seller_gstin"       varchar(15),
        "sac_code"           varchar(8),
        "tax_rate"           numeric(5,2) NOT NULL DEFAULT 18,
        "invoice_prefix"     varchar(3)   NOT NULL DEFAULT 'INV',
        "grace_days"         integer      NOT NULL DEFAULT 7,
        "billing_started_at" timestamptz,
        "updated_at"         timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_settings" PRIMARY KEY ("one_row"),
        CONSTRAINT "ck_platform_settings_one_row" CHECK ("one_row"),
        CONSTRAINT "ck_platform_settings_tax_rate" CHECK ("tax_rate" BETWEEN 0 AND 100),
        CONSTRAINT "ck_platform_settings_grace" CHECK ("grace_days" BETWEEN 0 AND 60)
      )
    `);
    await queryRunner.query(`INSERT INTO "platform_settings" DEFAULT VALUES`);

    await queryRunner.query(`
      CREATE TABLE "plans" (
        "id"                  uuid          NOT NULL DEFAULT gen_random_uuid(),
        "name"                varchar(80)   NOT NULL,
        "description"         varchar(300)  NOT NULL DEFAULT '',
        "monthly_price"       numeric(12,2),
        "yearly_price"        numeric(12,2),
        "max_branches"        integer,
        "max_cases_per_month" integer,
        "reports_included"    boolean       NOT NULL DEFAULT true,
        "is_public"           boolean       NOT NULL DEFAULT true,
        "position"            integer       NOT NULL DEFAULT 0,
        "status"              varchar(20)   NOT NULL DEFAULT 'ACTIVE',
        "created_at"          timestamptz   NOT NULL DEFAULT now(),
        "updated_at"          timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_plans" PRIMARY KEY ("id"),
        CONSTRAINT "uq_plans_name" UNIQUE ("name"),
        CONSTRAINT "ck_plans_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "ck_plans_price" CHECK (coalesce("monthly_price", "yearly_price") IS NOT NULL
          AND "monthly_price" > 0 AND "yearly_price" > 0),
        CONSTRAINT "ck_plans_limits" CHECK ("max_branches" > 0 AND "max_cases_per_month" > 0)
      )
    `);

    // What one laboratory agreed to. Copied from the plan when it pays, never
    // read through it: a plan's new price is for the next laboratory.
    await queryRunner.query(`
      CREATE TABLE "subscriptions" (
        "tenant_id"           uuid          NOT NULL,
        "plan_id"             uuid          NOT NULL,
        "billing_cycle"       varchar(10)   NOT NULL,
        "price"               numeric(12,2) NOT NULL,
        "max_branches"        integer,
        "max_cases_per_month" integer,
        "paid_until"          timestamptz   NOT NULL,
        "next_plan_id"        uuid,
        "next_billing_cycle"  varchar(10),
        "cancelled_at"        timestamptz,
        "created_at"          timestamptz   NOT NULL DEFAULT now(),
        "updated_at"          timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_subscriptions" PRIMARY KEY ("tenant_id"),
        CONSTRAINT "fk_subscriptions_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_subscriptions_plan" FOREIGN KEY ("plan_id")
          REFERENCES "plans" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_subscriptions_next_plan" FOREIGN KEY ("next_plan_id")
          REFERENCES "plans" ("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_subscriptions_cycle" CHECK ("billing_cycle" IN ('MONTHLY', 'YEARLY')),
        CONSTRAINT "ck_subscriptions_next_cycle"
          CHECK ("next_billing_cycle" IN ('MONTHLY', 'YEARLY')
             AND ("next_plan_id" IS NULL) = ("next_billing_cycle" IS NULL)),
        CONSTRAINT "ck_subscriptions_price" CHECK ("price" >= 0),
        CONSTRAINT "ck_subscriptions_limits"
          CHECK ("max_branches" > 0 AND "max_cases_per_month" > 0)
      )
    `);

    // Who a laboratory's invoices are made out to.
    await queryRunner.query(`
      CREATE TABLE "billing_details" (
        "tenant_id"  uuid         NOT NULL,
        "name"       varchar(200) NOT NULL,
        "address"    varchar(500) NOT NULL,
        "state_code" varchar(2)   NOT NULL,
        "gstin"      varchar(15),
        "updated_at" timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_billing_details" PRIMARY KEY ("tenant_id"),
        CONSTRAINT "fk_billing_details_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_billing_details_state"
          CHECK ("gstin" IS NULL OR left("gstin", 2) = "state_code")
      )
    `);

    // One charge. It has no invoice number until it is paid: a numbered tax
    // invoice owes tax whether or not the laboratory ever pays it.
    await queryRunner.query(`
      CREATE TABLE "platform_invoices" (
        "id"                  uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"           uuid          NOT NULL,
        "status"              varchar(10)   NOT NULL DEFAULT 'DUE',
        "number"              varchar(16),
        "plan_id"             uuid          NOT NULL,
        "plan_name"           varchar(80)   NOT NULL,
        "billing_cycle"       varchar(10)   NOT NULL,
        "max_branches"        integer,
        "max_cases_per_month" integer,
        "reports_included"    boolean       NOT NULL,
        "starts_when_paid"    boolean       NOT NULL,
        "price"               numeric(12,2) NOT NULL,
        "credit"              numeric(12,2) NOT NULL DEFAULT 0,
        "tax_rate"            numeric(5,2)  NOT NULL,
        "seller_name"         varchar(200)  NOT NULL,
        "seller_address"      varchar(500)  NOT NULL,
        "seller_gstin"        varchar(15),
        "sac_code"            varchar(8),
        "buyer_name"          varchar(200)  NOT NULL,
        "buyer_address"       varchar(500)  NOT NULL,
        "buyer_state_code"    varchar(2)    NOT NULL,
        "buyer_gstin"         varchar(15),
        "taxable" numeric(12,2) GENERATED ALWAYS AS ("price" - "credit") STORED,
        "cgst"    numeric(12,2) GENERATED ALWAYS AS
          (CASE WHEN ${SAME_STATE} THEN ${HALF} ELSE 0 END) STORED,
        "sgst"    numeric(12,2) GENERATED ALWAYS AS
          (CASE WHEN ${SAME_STATE} THEN ${HALF} ELSE 0 END) STORED,
        "igst"    numeric(12,2) GENERATED ALWAYS AS
          (CASE WHEN NOT ${SAME_STATE} THEN ${WHOLE} ELSE 0 END) STORED,
        "total"   numeric(12,2) GENERATED ALWAYS AS
          ("price" - "credit" + CASE WHEN "seller_gstin" IS NULL THEN 0
                                     WHEN ${SAME_STATE} THEN 2 * ${HALF}
                                     ELSE ${WHOLE} END) STORED,
        "due_at"              timestamptz   NOT NULL,
        "paid_at"             timestamptz,
        "period_starts_at"    timestamptz,
        "period_ends_at"      timestamptz,
        "paid_how"            varchar(20),
        "payment_reference"   varchar(120),
        "recorded_by"         uuid,
        "voided_at"           timestamptz,
        "created_at"          timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_invoices" PRIMARY KEY ("id"),
        CONSTRAINT "uq_platform_invoices_number" UNIQUE ("number"),
        CONSTRAINT "fk_platform_invoices_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_platform_invoices_plan" FOREIGN KEY ("plan_id")
          REFERENCES "plans" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_platform_invoices_recorded_by" FOREIGN KEY ("recorded_by")
          REFERENCES "platform_operators" ("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_platform_invoices_status" CHECK ("status" IN ('DUE', 'PAID', 'VOID')),
        CONSTRAINT "ck_platform_invoices_cycle" CHECK ("billing_cycle" IN ('MONTHLY', 'YEARLY')),
        CONSTRAINT "ck_platform_invoices_credit" CHECK ("credit" >= 0 AND "credit" < "price"),
        CONSTRAINT "ck_platform_invoices_untaxed" CHECK ("seller_gstin" IS NOT NULL OR "tax_rate" = 0),
        CONSTRAINT "ck_platform_invoices_paid" CHECK (("status" = 'PAID') = (
          num_nonnulls("number", "paid_at", "period_starts_at", "period_ends_at", "paid_how") = 5)),
        CONSTRAINT "ck_platform_invoices_numbered"
          CHECK ("status" = 'PAID' OR ("number" IS NULL AND "paid_at" IS NULL))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_platform_invoices_one_due"
        ON "platform_invoices" ("tenant_id") WHERE "status" = 'DUE'
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_platform_invoices_tenant" ON "platform_invoices" ("tenant_id", "created_at")`,
    );
    await queryRunner.query(`
      CREATE TABLE "platform_invoice_counters" (
        "financial_year" varchar(5) NOT NULL,
        "last_number"    integer    NOT NULL,
        CONSTRAINT "pk_platform_invoice_counters" PRIMARY KEY ("financial_year")
      )
    `);
    // Every payment page ever made for a charge, so that money paid through an
    // old one still finds what it was for.
    await queryRunner.query(`
      CREATE TABLE "platform_payment_links" (
        "id"         varchar(60)  NOT NULL,
        "invoice_id" uuid         NOT NULL,
        "url"        varchar(300) NOT NULL,
        "expires_at" timestamptz  NOT NULL,
        "created_at" timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_payment_links" PRIMARY KEY ("id"),
        CONSTRAINT "fk_platform_payment_links_invoice" FOREIGN KEY ("invoice_id")
          REFERENCES "platform_invoices" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_platform_payment_links_invoice" ON "platform_payment_links" ("invoice_id")`,
    );

    // Email to laboratory owners. `about` is what it is for, and unique, so
    // however often a job runs nobody is told the same thing twice.
    await queryRunner.query(`
      CREATE TABLE "platform_emails" (
        "id"              uuid         NOT NULL DEFAULT gen_random_uuid(),
        "about"           varchar(200) NOT NULL,
        "tenant_id"       uuid,
        "to_address"      varchar(255) NOT NULL,
        "subject"         varchar(200) NOT NULL,
        "body"            text         NOT NULL,
        "attempts"        integer      NOT NULL DEFAULT 0,
        "next_attempt_at" timestamptz  NOT NULL DEFAULT now(),
        "sent_at"         timestamptz,
        "failed_at"       timestamptz,
        "failure"         varchar(500),
        "created_at"      timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_emails" PRIMARY KEY ("id"),
        CONSTRAINT "uq_platform_emails_about" UNIQUE ("about"),
        CONSTRAINT "fk_platform_emails_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_platform_emails_waiting" ON "platform_emails" ("next_attempt_at")
        WHERE "sent_at" IS NULL AND "failed_at" IS NULL
    `);
    await queryRunner.query(`
      CREATE TABLE "platform_jobs" (
        "name"       varchar(60) NOT NULL,
        "last_ok_at" timestamptz NOT NULL,
        CONSTRAINT "pk_platform_jobs" PRIMARY KEY ("name")
      )
    `);

    // The one answer to "where does this laboratory stand". Worked out from two
    // dates and never stored, so nothing has to run for it to be true.
    //
    //   NONE        no plan and no trial: made before either existed
    //   TRIAL       trying it
    //   ACTIVE      paid
    //   DUE         the date has passed; everything still works for the grace days
    //   RESTRICTED  no new cases. Everything already there still works
    //
    // Nothing lapses before billing starts, and a trial that ran out earlier is
    // given its grace days from then.
    await queryRunner.query(`
      CREATE VIEW "laboratory_billing" AS
      SELECT d.*,
             CASE
               WHEN d."covered_until" IS NULL THEN 'NONE'
               WHEN d."covered_until" > now() OR d."billing_started_at" IS NULL
                 THEN CASE WHEN d."plan_id" IS NULL THEN 'TRIAL' ELSE 'ACTIVE' END
               WHEN d."restricted_from" > now() THEN 'DUE'
               ELSE 'RESTRICTED'
             END AS "stage"
        FROM (
          SELECT t."id" AS "tenant_id", s."plan_id", s."billing_cycle", s."price",
                 s."max_branches", s."max_cases_per_month", s."next_plan_id",
                 s."next_billing_cycle", s."cancelled_at", c."covered_until",
                 p."billing_started_at",
                 -- Somebody who cancelled chose the day it ends.
                 c."covered_until" + CASE WHEN s."cancelled_at" IS NULL
                                          THEN make_interval(days => p."grace_days")
                                          ELSE interval '0' END AS "restricted_from"
            FROM "tenants" t
            CROSS JOIN "platform_settings" p
            LEFT JOIN "subscriptions" s ON s."tenant_id" = t."id"
            CROSS JOIN LATERAL (
              SELECT CASE WHEN coalesce(s."paid_until", t."trial_ends_at") IS NOT NULL
                          THEN greatest(coalesce(s."paid_until", t."trial_ends_at"),
                                        p."billing_started_at") END AS "covered_until"
            ) c
        ) d
    `);
    // Counting a laboratory's cases this month, when one is created.
    await queryRunner.query(
      `CREATE INDEX "ix_orders_tenant_created" ON "orders" ("tenant_id", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "ix_orders_tenant_created"`);
    await queryRunner.query(`DROP VIEW "laboratory_billing"`);
    for (const table of [
      "platform_jobs",
      "platform_emails",
      "platform_payment_links",
      "platform_invoice_counters",
      "platform_invoices",
      "billing_details",
      "subscriptions",
      "plans",
      "platform_settings",
    ]) {
      await queryRunner.query(`DROP TABLE "${table}"`);
    }
  }
}
