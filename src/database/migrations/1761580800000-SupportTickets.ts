import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A laboratory asking for help (docs/SAAS_PLAN.md §6.1, docs/DATABASE.md §55).
 *
 * `number` is what somebody reads out on the telephone. It counts for the whole
 * business and may skip one, which `NumberingService`, counting for one
 * laboratory without gaps, does not do.
 */
export class SupportTickets1761580800000 implements MigrationInterface {
  name = "SupportTickets1761580800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "support_tickets" (
        "id"          uuid          NOT NULL DEFAULT gen_random_uuid(),
        "number"      integer       GENERATED ALWAYS AS IDENTITY (START WITH 1001),
        "tenant_id"   uuid          NOT NULL,
        "user_id"     uuid          NOT NULL,
        "raised_by"   varchar(200)  NOT NULL,
        "phone"       varchar(30)   NOT NULL,
        "subject"     varchar(120)  NOT NULL,
        "message"     varchar(2000) NOT NULL,
        "created_at"  timestamptz   NOT NULL DEFAULT now(),
        "resolved_at" timestamptz,
        "resolved_by" uuid,
        "answer"      varchar(2000) NOT NULL DEFAULT '',
        CONSTRAINT "pk_support_tickets" PRIMARY KEY ("id"),
        CONSTRAINT "uq_support_tickets_number" UNIQUE ("number"),
        CONSTRAINT "fk_support_tickets_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_support_tickets_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_support_tickets_resolved_by" FOREIGN KEY ("resolved_by")
          REFERENCES "platform_operators" ("id") ON DELETE RESTRICT,
        -- Somebody has to be able to call back.
        CONSTRAINT "ck_support_tickets_phone"
          CHECK (length(regexp_replace("phone", '[^0-9]', '', 'g')) BETWEEN 10 AND 15),
        CONSTRAINT "ck_support_tickets_resolved" CHECK (
          ("resolved_at" IS NULL) = ("resolved_by" IS NULL)
          AND ("resolved_at" IS NOT NULL OR "answer" = '')
        )
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_support_tickets_tenant" ON "support_tickets" ("tenant_id", "created_at" DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_support_tickets_open" ON "support_tickets" ("created_at" DESC)
        WHERE "resolved_at" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "support_tickets"`);
  }
}
