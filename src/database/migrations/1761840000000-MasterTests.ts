import type { MigrationInterface, QueryRunner } from "typeorm";

/** What the master list is made of, each before what it names. */
const LISTS = [
  "package_tests",
  "packages",
  "tests",
  "narrative_templates",
  "antibiotics",
  "organisms",
  "containers",
  "sample_types",
  "departments",
];

/**
 * The test list new laboratories are given, apart from any laboratory's own
 * (docs/DATABASE.md §52.6).
 *
 * It is a row in `tenants` with a status of its own, so that it is kept in the
 * same tables, and under the same rules, as a laboratory's list. It is no
 * laboratory: nobody belongs to it, and `laboratory_billing`, which every list
 * and count of laboratories goes through, leaves it out.
 */
export class MasterTests1761840000000 implements MigrationInterface {
  name = "MasterTests1761840000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "tenants"
        DROP CONSTRAINT "ck_tenants_status",
        ADD CONSTRAINT "ck_tenants_status"
          CHECK ("status" IN ('PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE', 'MASTER'))
    `);
    await queryRunner.query(billingView(`WHERE t."status" <> 'MASTER'`));
    // It named the laboratory whose own list was copied.
    await queryRunner.query(`ALTER TABLE "platform_settings" DROP COLUMN "starter_tenant_id"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "platform_settings" ADD COLUMN "starter_tenant_id" uuid
        CONSTRAINT "fk_platform_settings_starter_tenant"
          REFERENCES "tenants" ("id") ON DELETE SET NULL
    `);
    await queryRunner.query(billingView(""));
    for (const table of LISTS) {
      await queryRunner.query(
        `DELETE FROM "${table}"
          WHERE "tenant_id" IN (SELECT "id" FROM "tenants" WHERE "status" = 'MASTER')`,
      );
    }
    await queryRunner.query(`DELETE FROM "tenants" WHERE "status" = 'MASTER'`);
    await queryRunner.query(`
      ALTER TABLE "tenants"
        DROP CONSTRAINT "ck_tenants_status",
        ADD CONSTRAINT "ck_tenants_status"
          CHECK ("status" IN ('PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE'))
    `);
  }
}

/** As `PlansAndBilling` made it, except for which rows of `tenants` it reads. */
const billingView = (which: string) => `
  CREATE OR REPLACE VIEW "laboratory_billing" AS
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
        ${which}
    ) d`;
