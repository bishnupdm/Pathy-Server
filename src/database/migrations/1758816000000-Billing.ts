import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Invoices and payments (docs/PHASES.md §15, docs/DATABASE.md §21, §22).
 *
 * Written by hand, like every migration here: composite foreign keys,
 * generated columns and CHECK constraints are all invisible to
 * `migration:generate` (see README.md).
 *
 * Phase 9 is a hard gate — "invoice and payment totals remain consistent
 * under concurrent requests" (docs/PHASES.md §15, §33) — and this migration
 * is where most of that consistency is actually enforced. Four devices do
 * the work, none of them in application code:
 *
 * 1. **`total` and `balance_amount` are generated columns.** PostgreSQL
 *    computes `subtotal - discount + tax` and then subtracts `paid_amount`.
 *    The application cannot write either, so a total can never disagree
 *    with the figures it is made of — not through a bug, not through a
 *    partial update, not through a client sending a stale number.
 *
 *    `balance_amount` repeats the total's expression rather than referring
 *    to `total`, because a generated column may not reference another
 *    generated column. The duplication is the price of having both.
 *
 * 2. **`ck_invoices_not_overpaid`.** `paid_amount` may never exceed the
 *    total, so `balance_amount` can never go negative. This is what makes
 *    two simultaneous payments safe at the level that matters: whichever
 *    commits second is refused by the database if together they would
 *    overpay, regardless of what either request believed the balance to be.
 *
 * 3. **`ck_invoices_status_matches_paid`.** The status is a *function* of
 *    the money, and this constraint says so in SQL. A row whose status
 *    claims `PAID` while a balance is outstanding cannot be stored at all.
 *    `CANCELLED` is exempt because withdrawal is not derivable from an
 *    amount.
 *
 * 4. **Every money column is `NUMERIC(12,2)`.** Never float
 *    (docs/DATABASE.md §2, §21). The sums that maintain `paid_amount` are
 *    computed by PostgreSQL, in NUMERIC, from the payment rows.
 *
 * Like an order, an invoice inherits its branch — and here its tenant and
 * money too — from the order it bills, so there is no mismatched pair for a
 * caller to send.
 */
export class Billing1758816000000 implements MigrationInterface {
  name = "Billing1758816000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // --------------------------------------------------------------- invoices
    await queryRunner.query(`
      CREATE TABLE "invoices" (
        "id"             uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"      uuid          NOT NULL,
        "branch_id"      uuid          NOT NULL,
        "order_id"       uuid          NOT NULL,
        "invoice_number" varchar(50)   NOT NULL,
        "subtotal"       numeric(12,2) NOT NULL DEFAULT 0,
        "discount"       numeric(12,2) NOT NULL DEFAULT 0,
        "tax"            numeric(12,2) NOT NULL DEFAULT 0,
        "total"          numeric(12,2) NOT NULL
          GENERATED ALWAYS AS ("subtotal" - "discount" + "tax") STORED,
        "paid_amount"    numeric(12,2) NOT NULL DEFAULT 0,
        "balance_amount" numeric(12,2) NOT NULL
          GENERATED ALWAYS AS ("subtotal" - "discount" + "tax" - "paid_amount") STORED,
        "status"         varchar(20)   NOT NULL DEFAULT 'ISSUED',
        "created_at"     timestamptz   NOT NULL DEFAULT now(),
        "updated_at"     timestamptz   NOT NULL DEFAULT now(),
        "version"        integer       NOT NULL DEFAULT 1,
        CONSTRAINT "pk_invoices" PRIMARY KEY ("id"),
        CONSTRAINT "ck_invoices_status"
          CHECK ("status" IN ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED')),
        CONSTRAINT "ck_invoices_amounts_non_negative" CHECK (
          "subtotal" >= 0 AND "discount" >= 0 AND "tax" >= 0 AND "paid_amount" >= 0
        ),
        -- A discount is a reduction, not a credit note. Anything larger than
        -- what was charged is a different transaction.
        CONSTRAINT "ck_invoices_discount_within_subtotal" CHECK ("discount" <= "subtotal"),
        -- The balance can therefore never be negative, and two concurrent
        -- payments that would together overpay cannot both commit.
        CONSTRAINT "ck_invoices_not_overpaid"
          CHECK ("paid_amount" <= "subtotal" - "discount" + "tax"),
        -- Status is a function of the money. Withdrawal is the exception:
        -- nothing about an amount says an invoice was cancelled.
        CONSTRAINT "ck_invoices_status_matches_paid" CHECK (
          "status" = 'CANCELLED'
          OR "status" = (
            CASE
              WHEN "paid_amount" >= "subtotal" - "discount" + "tax" THEN 'PAID'
              WHEN "paid_amount" > 0                               THEN 'PARTIALLY_PAID'
              ELSE 'ISSUED'
            END
          )
        ),
        CONSTRAINT "ck_invoices_version_positive" CHECK ("version" >= 1),
        CONSTRAINT "fk_invoices_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_invoices_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_invoices_order" FOREIGN KEY ("order_id", "tenant_id")
          REFERENCES "orders" ("id", "tenant_id") ON DELETE RESTRICT,
        -- Target for the composite foreign key payments carry.
        CONSTRAINT "uq_invoices_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // Numbered per branch, like orders: two branches issue their own
    // invoices and neither needs to know about the other's counter
    // (docs/DATABASE.md §21).
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_invoices_tenant_branch_number"
        ON "invoices" ("tenant_id", "branch_id", "invoice_number")
    `);
    // One live invoice per order — a second would double-bill the patient.
    // Partial, so a withdrawn invoice can be re-issued after a mistake.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_invoices_order"
        ON "invoices" ("tenant_id", "order_id")
        WHERE "status" <> 'CANCELLED'
    `);
    await queryRunner.query(`CREATE INDEX "ix_invoices_tenant" ON "invoices" ("tenant_id")`);
    await queryRunner.query(`
      CREATE INDEX "ix_invoices_branch_created"
        ON "invoices" ("tenant_id", "branch_id", "created_at" DESC)
    `);
    // "What is still owed at this branch" — the question the billing screen
    // and every future dashboard asks (docs/PHASES.md §15).
    await queryRunner.query(`
      CREATE INDEX "ix_invoices_outstanding"
        ON "invoices" ("tenant_id", "branch_id")
        WHERE "status" IN ('ISSUED', 'PARTIALLY_PAID')
    `);

    // --------------------------------------------------------------- payments
    await queryRunner.query(`
      CREATE TABLE "payments" (
        "id"             uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"      uuid          NOT NULL,
        "branch_id"      uuid          NOT NULL,
        "invoice_id"     uuid          NOT NULL,
        "payment_number" varchar(50)   NOT NULL,
        "amount"         numeric(12,2) NOT NULL,
        "method"         varchar(20)   NOT NULL,
        "status"         varchar(20)   NOT NULL DEFAULT 'COMPLETED',
        "reference"      varchar(100),
        "paid_at"        timestamptz   NOT NULL DEFAULT now(),
        "created_by"     uuid,
        "created_at"     timestamptz   NOT NULL DEFAULT now(),
        "updated_at"     timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_payments" PRIMARY KEY ("id"),
        CONSTRAINT "ck_payments_status" CHECK ("status" IN ('COMPLETED', 'VOIDED')),
        CONSTRAINT "ck_payments_method"
          CHECK ("method" IN ('CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER')),
        -- A payment of nothing is not a payment, and a negative one is a
        -- refund — which would be a different record, not this one wearing a
        -- minus sign.
        CONSTRAINT "ck_payments_amount_positive" CHECK ("amount" > 0),
        CONSTRAINT "fk_payments_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_payments_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_payments_invoice" FOREIGN KEY ("invoice_id", "tenant_id")
          REFERENCES "invoices" ("id", "tenant_id") ON DELETE RESTRICT,
        -- The user is a global identity, so this key is single-column by
        -- nature rather than by omission (docs/MULTI_TENANCY.md §13).
        CONSTRAINT "fk_payments_created_by" FOREIGN KEY ("created_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_payments_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // Receipt numbers are server-authoritative and unique per branch
    // (docs/DATABASE.md §22, docs/PRD.md §17).
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_payments_tenant_branch_number"
        ON "payments" ("tenant_id", "branch_id", "payment_number")
    `);
    // The payment history of one invoice, and the sum that maintains its
    // `paid_amount`.
    await queryRunner.query(
      `CREATE INDEX "ix_payments_invoice" ON "payments" ("tenant_id", "invoice_id")`,
    );
    await queryRunner.query(`CREATE INDEX "ix_payments_tenant" ON "payments" ("tenant_id")`);
    await queryRunner.query(`
      CREATE INDEX "ix_payments_branch_paid_at"
        ON "payments" ("tenant_id", "branch_id", "paid_at" DESC)
    `);
  }

  /** Reverse order, so every dependant is gone before what it depends on. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ["payments", "invoices"]) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
    }
  }
}
