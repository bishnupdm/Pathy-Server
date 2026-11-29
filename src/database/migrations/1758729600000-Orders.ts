import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Orders and their lines (docs/PHASES.md §14, docs/DATABASE.md §19, §20).
 *
 * Written by hand, like every migration here: composite foreign keys and
 * CHECK constraints are both invisible to `migration:generate`
 * (see README.md).
 *
 * Four things in this migration carry the phase's central requirement —
 * *order pricing must not depend on the current master-data price* — into
 * the database itself:
 *
 * 1. **`order_items.price` is a copy, not a reference.** Nothing joins back
 *    to `tests.price` to work out what an order cost.
 *
 * 2. **`order_items.net_amount` is a generated column.** PostgreSQL computes
 *    `price - discount` and the application cannot write it, so the three
 *    figures can never drift apart — not through a bug, not through a
 *    partial update, not through a client sending a stale total.
 *
 * 3. **Every money column is `NUMERIC(12,2)`.** Never float
 *    (docs/DATABASE.md §2, §21).
 *
 * 4. **The order's totals are summed in SQL**, from these rows, in NUMERIC.
 *    No total is ever computed in JavaScript, whose only numeric type is a
 *    double.
 *
 * `orders` carries `patient_id` as well as `visit_id` even though the visit
 * already names the patient: Phase 10's worklists and Phase 15's dashboards
 * filter orders by patient directly, and the composite foreign key means the
 * database still refuses a patient from another laboratory.
 */
export class Orders1758729600000 implements MigrationInterface {
  name = "Orders1758729600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ----------------------------------------------------------------- orders
    await queryRunner.query(`
      CREATE TABLE "orders" (
        "id"              uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"       uuid          NOT NULL,
        "branch_id"       uuid          NOT NULL,
        "patient_id"      uuid          NOT NULL,
        "visit_id"        uuid          NOT NULL,
        "order_number"    varchar(50)   NOT NULL,
        "status"          varchar(20)   NOT NULL DEFAULT 'CONFIRMED',
        "priority"        varchar(20)   NOT NULL DEFAULT 'ROUTINE',
        "total_amount"    numeric(12,2) NOT NULL DEFAULT 0,
        "discount_amount" numeric(12,2) NOT NULL DEFAULT 0,
        "net_amount"      numeric(12,2) NOT NULL DEFAULT 0,
        "created_by"      uuid,
        "created_at"      timestamptz   NOT NULL DEFAULT now(),
        "updated_at"      timestamptz   NOT NULL DEFAULT now(),
        "version"         integer       NOT NULL DEFAULT 1,
        CONSTRAINT "pk_orders" PRIMARY KEY ("id"),
        CONSTRAINT "ck_orders_status"
          CHECK ("status" IN ('CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
        CONSTRAINT "ck_orders_priority"
          CHECK ("priority" IN ('ROUTINE', 'URGENT', 'STAT')),
        CONSTRAINT "ck_orders_amounts_non_negative" CHECK (
          "total_amount" >= 0 AND "discount_amount" >= 0 AND "net_amount" >= 0
        ),
        -- The three figures must agree. They are maintained together by one
        -- statement, and this is what says so.
        CONSTRAINT "ck_orders_net_amount"
          CHECK ("net_amount" = "total_amount" - "discount_amount"),
        CONSTRAINT "ck_orders_discount_within_total"
          CHECK ("discount_amount" <= "total_amount"),
        CONSTRAINT "ck_orders_version_positive" CHECK ("version" >= 1),
        CONSTRAINT "fk_orders_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_orders_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_orders_patient" FOREIGN KEY ("patient_id", "tenant_id")
          REFERENCES "patients" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_orders_visit" FOREIGN KEY ("visit_id", "tenant_id")
          REFERENCES "visits" ("id", "tenant_id") ON DELETE RESTRICT,
        -- The user is a global identity, so this key is single-column by
        -- nature rather than by omission (docs/MULTI_TENANCY.md §13).
        CONSTRAINT "fk_orders_created_by" FOREIGN KEY ("created_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        -- Target for the composite foreign keys invoices, samples and
        -- results will carry.
        CONSTRAINT "uq_orders_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // Unique per branch, not per tenant: two branches number their own
    // orders and neither needs to know about the other's counter
    // (docs/DATABASE.md §19).
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_orders_tenant_branch_number"
        ON "orders" ("tenant_id", "branch_id", "order_number")
    `);
    await queryRunner.query(`CREATE INDEX "ix_orders_tenant" ON "orders" ("tenant_id")`);
    await queryRunner.query(`CREATE INDEX "ix_orders_visit" ON "orders" ("tenant_id", "visit_id")`);
    await queryRunner.query(
      `CREATE INDEX "ix_orders_patient" ON "orders" ("tenant_id", "patient_id")`,
    );
    // The branch worklist — the query the orders screen runs constantly.
    await queryRunner.query(`
      CREATE INDEX "ix_orders_branch_created"
        ON "orders" ("tenant_id", "branch_id", "created_at" DESC)
    `);

    // ------------------------------------------------------------ order_items
    await queryRunner.query(`
      CREATE TABLE "order_items" (
        "id"         uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"  uuid          NOT NULL,
        "order_id"   uuid          NOT NULL,
        "test_id"    uuid,
        "package_id" uuid,
        "price"      numeric(12,2) NOT NULL DEFAULT 0,
        "discount"   numeric(12,2) NOT NULL DEFAULT 0,
        -- Computed and stored by PostgreSQL. The application cannot write it,
        -- so it cannot disagree with the two columns it is derived from.
        "net_amount" numeric(12,2) NOT NULL GENERATED ALWAYS AS ("price" - "discount") STORED,
        "status"     varchar(20)   NOT NULL DEFAULT 'PENDING',
        "created_at" timestamptz   NOT NULL DEFAULT now(),
        "updated_at" timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_order_items" PRIMARY KEY ("id"),
        CONSTRAINT "ck_order_items_status"
          CHECK ("status" IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
        -- A line names a test, or a package, or both — the last being a test
        -- expanded out of a package. A line naming neither charges for
        -- nothing.
        CONSTRAINT "ck_order_items_names_something"
          CHECK ("test_id" IS NOT NULL OR "package_id" IS NOT NULL),
        CONSTRAINT "ck_order_items_amounts_non_negative"
          CHECK ("price" >= 0 AND "discount" >= 0),
        CONSTRAINT "ck_order_items_discount_within_price" CHECK ("discount" <= "price"),
        -- Lines die with their order; the order itself is never deleted.
        CONSTRAINT "fk_order_items_order" FOREIGN KEY ("order_id", "tenant_id")
          REFERENCES "orders" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_order_items_test" FOREIGN KEY ("test_id", "tenant_id")
          REFERENCES "tests" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_order_items_package" FOREIGN KEY ("package_id", "tenant_id")
          REFERENCES "packages" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "uq_order_items_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // Duplicate prevention (docs/DESIGN.md §30). A test appears at most once
    // on an order, whether added on its own or expanded out of a package.
    // Partial, because the rows carrying a package's charge have no test and
    // several of them may sit on one order.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_order_items_order_test"
        ON "order_items" ("order_id", "test_id")
        WHERE "test_id" IS NOT NULL
    `);
    await queryRunner.query(`CREATE INDEX "ix_order_items_order" ON "order_items" ("order_id")`);
    await queryRunner.query(`CREATE INDEX "ix_order_items_tenant" ON "order_items" ("tenant_id")`);
    await queryRunner.query(
      `CREATE INDEX "ix_order_items_test" ON "order_items" ("tenant_id", "test_id")`,
    );
  }

  /** Reverse order, so every dependant is gone before what it depends on. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ["order_items", "orders"]) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
    }
  }
}
