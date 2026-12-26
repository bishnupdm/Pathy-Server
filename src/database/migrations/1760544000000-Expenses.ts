import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What the laboratory spends, and who may see how it is doing
 * (docs/DATABASE.md §48, docs/UI_IMPLEMENTATION_PLAN.md §AZ).
 *
 * Adds one table and three permission codes, and changes no existing row. The
 * codes are granted to nobody: the account owner holds the whole catalogue
 * already, and anybody else is given them on purpose.
 */
export class Expenses1760544000000 implements MigrationInterface {
  name = "Expenses1760544000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "permissions" ("code", "description")
      VALUES
        ('business:read',  'View business figures and reports'),
        ('expense:read',   'View expenses'),
        ('expense:manage', 'Record, correct and void expenses')
      ON CONFLICT ("code") DO NOTHING
    `);

    await queryRunner.query(`
      CREATE TABLE "expenses" (
        "id"           uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"    uuid          NOT NULL,
        "branch_id"    uuid          NOT NULL,
        "expense_date" date          NOT NULL,
        "category"     varchar(30)   NOT NULL,
        "amount"       numeric(12,2) NOT NULL,
        "method"       varchar(20)   NOT NULL,
        "paid_to"      varchar(200),
        "reference"    varchar(100),
        "note"         varchar(500),
        "status"       varchar(20)   NOT NULL DEFAULT 'RECORDED',
        "void_reason"  varchar(300),
        "voided_at"    timestamptz,
        "voided_by"    uuid,
        "created_by"   uuid,
        "updated_by"   uuid,
        "version"      integer       NOT NULL DEFAULT 1,
        "created_at"   timestamptz   NOT NULL DEFAULT now(),
        "updated_at"   timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_expenses" PRIMARY KEY ("id"),
        CONSTRAINT "ck_expenses_amount" CHECK ("amount" > 0),
        CONSTRAINT "ck_expenses_category" CHECK ("category" IN (
          'REAGENTS', 'CONSUMABLES', 'SALARY', 'RENT', 'UTILITIES', 'EQUIPMENT',
          'MAINTENANCE', 'OUTSIDE_LAB', 'TRANSPORT', 'OFFICE', 'MARKETING',
          'TAXES', 'OTHER'
        )),
        CONSTRAINT "ck_expenses_method" CHECK ("method" IN (
          'CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER'
        )),
        CONSTRAINT "ck_expenses_status" CHECK ("status" IN ('RECORDED', 'VOIDED')),
        -- A void says why and when, and nothing else carries either.
        CONSTRAINT "ck_expenses_void" CHECK (
          ("status" = 'VOIDED') = ("void_reason" IS NOT NULL)
          AND ("status" = 'VOIDED') = ("voided_at" IS NOT NULL)
        ),
        CONSTRAINT "ck_expenses_version_positive" CHECK ("version" >= 1),
        CONSTRAINT "fk_expenses_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_expenses_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_expenses_created_by" FOREIGN KEY ("created_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_expenses_updated_by" FOREIGN KEY ("updated_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_expenses_voided_by" FOREIGN KEY ("voided_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_expenses_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_expenses_branch_date"
        ON "expenses" ("tenant_id", "branch_id", "expense_date")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "expenses"`);
    await queryRunner.query(`
      DELETE FROM "membership_permissions" WHERE "permission_id" IN (
        SELECT "id" FROM "permissions"
         WHERE "code" IN ('business:read', 'expense:read', 'expense:manage'))
    `);
    await queryRunner.query(`
      DELETE FROM "role_permissions" WHERE "permission_id" IN (
        SELECT "id" FROM "permissions"
         WHERE "code" IN ('business:read', 'expense:read', 'expense:manage'))
    `);
    await queryRunner.query(`
      DELETE FROM "permissions"
       WHERE "code" IN ('business:read', 'expense:read', 'expense:manage')
    `);
  }
}
