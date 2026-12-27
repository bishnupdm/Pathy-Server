import type { MigrationInterface, QueryRunner } from "typeorm";

const ONLY_APPENDED = `RAISE EXCEPTION 'audit_logs is append-only';`;

/**
 * A laboratory taking its data away, closing, and being erased
 * (docs/SAAS_PLAN.md §7, docs/DATABASE.md §54).
 */
export class LeavingAndErasing1761494400000 implements MigrationInterface {
  name = "LeavingAndErasing1761494400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Null, as it starts, is "keep for ever": how long is a question for a
    // lawyer, and nothing is erased until somebody has answered it.
    await queryRunner.query(`
      ALTER TABLE "platform_settings" ADD COLUMN "keep_closed_days" integer
        CONSTRAINT "ck_platform_settings_keep_closed" CHECK ("keep_closed_days" BETWEEN 0 AND 7300)
    `);
    await queryRunner.query(`
      CREATE TABLE "laboratory_closures" (
        "tenant_id"       uuid         NOT NULL,
        "asked_by"        varchar(200) NOT NULL,
        "reason"          varchar(300) NOT NULL DEFAULT '',
        "asked_at"        timestamptz  NOT NULL DEFAULT now(),
        "closes_at"       timestamptz  NOT NULL,
        "closed_at"       timestamptz,
        "erased_at"       timestamptz,
        "files_erased_at" timestamptz,
        CONSTRAINT "pk_laboratory_closures" PRIMARY KEY ("tenant_id"),
        CONSTRAINT "fk_laboratory_closures_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_laboratory_closures_order"
          CHECK (("erased_at" IS NULL OR "closed_at" IS NOT NULL)
             AND ("files_erased_at" IS NULL OR "erased_at" IS NOT NULL))
      )
    `);

    // One download, by whoever holds the ticket, once.
    await queryRunner.query(`
      CREATE TABLE "data_exports" (
        "id"            uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"     uuid        NOT NULL,
        "month"         varchar(7),
        "token_hash"    varchar(64) NOT NULL,
        "expires_at"    timestamptz NOT NULL,
        "downloaded_at" timestamptz,
        "created_at"    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_data_exports" PRIMARY KEY ("id"),
        CONSTRAINT "uq_data_exports_token_hash" UNIQUE ("token_hash"),
        CONSTRAINT "fk_data_exports_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT
      )
    `);

    // The activity log stays append-only, with one way round it: the
    // transaction that erases a laboratory names that laboratory, and may then
    // delete that laboratory's entries and nobody else's.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "audit_logs_append_only"() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'DELETE'
           AND OLD."tenant_id"::text = current_setting('labman.erasing_tenant', true) THEN
          RETURN OLD;
        END IF;
        ${ONLY_APPENDED}
      END;
      $$ LANGUAGE plpgsql
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "audit_logs_append_only"() RETURNS trigger AS $$
      BEGIN
        ${ONLY_APPENDED}
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`DROP TABLE "data_exports"`);
    await queryRunner.query(`DROP TABLE "laboratory_closures"`);
    await queryRunner.query(`ALTER TABLE "platform_settings" DROP COLUMN "keep_closed_days"`);
  }
}
