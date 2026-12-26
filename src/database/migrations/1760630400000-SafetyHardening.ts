import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Who did what, and who may sign in (docs/DATABASE.md §49,
 * docs/UI_IMPLEMENTATION_PLAN.md §BA).
 *
 * Adds three tables and some nullable columns, and changes no existing row.
 * `audit:read` has been in the catalogue since the first migration.
 */
export class SafetyHardening1760630400000 implements MigrationInterface {
  name = "SafetyHardening1760630400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "audit_logs" (
        "id"           uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"    uuid         NOT NULL,
        "branch_id"    uuid,
        "user_id"      uuid,
        "actor_name"   varchar(200) NOT NULL,
        "entity"       varchar(40)  NOT NULL,
        "entity_id"    uuid,
        "entity_label" varchar(300),
        "action"       varchar(80)  NOT NULL,
        "changes"      jsonb,
        "request_id"   varchar(100),
        "ip_address"   varchar(45),
        "user_agent"   varchar(400),
        "created_at"   timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_audit_logs" PRIMARY KEY ("id"),
        CONSTRAINT "fk_audit_logs_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_audit_logs_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_audit_logs_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_audit_logs_tenant_created"
        ON "audit_logs" ("tenant_id", "created_at" DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_audit_logs_entity"
        ON "audit_logs" ("tenant_id", "entity", "entity_id")
    `);

    // A log that can be edited is not evidence of anything.
    await queryRunner.query(`
      CREATE FUNCTION "audit_logs_append_only"() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'audit_logs is append-only';
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "tr_audit_logs_append_only"
        BEFORE UPDATE OR DELETE ON "audit_logs"
        FOR EACH ROW EXECUTE FUNCTION "audit_logs_append_only"()
    `);

    // Keyed on a digest, so an address nobody holds is counted exactly as a
    // real one is and the table names no one.
    await queryRunner.query(`
      CREATE TABLE "sign_in_throttles" (
        "key"           varchar(80) NOT NULL,
        "failures"      integer     NOT NULL,
        "window_ends_at" timestamptz NOT NULL,
        CONSTRAINT "pk_sign_in_throttles" PRIMARY KEY ("key")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "password_resets" (
        "id"         uuid        NOT NULL DEFAULT gen_random_uuid(),
        "user_id"    uuid        NOT NULL,
        "token_hash" varchar(64) NOT NULL,
        "expires_at" timestamptz NOT NULL,
        "used_at"    timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_password_resets" PRIMARY KEY ("id"),
        CONSTRAINT "uq_password_resets_token_hash" UNIQUE ("token_hash"),
        CONSTRAINT "fk_password_resets_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_password_resets_user" ON "password_resets" ("user_id")`,
    );

    await queryRunner.query(`
      ALTER TABLE "users"
        ADD COLUMN "otp_secret" varchar(200),
        ADD COLUMN "otp_enabled_at" timestamptz,
        ADD COLUMN "otp_last_step" bigint,
        ADD COLUMN "otp_recovery_hashes" text[] NOT NULL DEFAULT '{}',
        ADD CONSTRAINT "ck_users_otp_enabled_has_secret"
          CHECK ("otp_enabled_at" IS NULL OR "otp_secret" IS NOT NULL)
    `);

    // Payments voided before today have no reason and none is invented for
    // them, so the check runs one way: only a voided payment may carry one.
    await queryRunner.query(`
      ALTER TABLE "payments"
        ADD COLUMN "void_reason" varchar(300),
        ADD COLUMN "voided_at" timestamptz,
        ADD COLUMN "voided_by" uuid,
        ADD CONSTRAINT "fk_payments_voided_by" FOREIGN KEY ("voided_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        ADD CONSTRAINT "ck_payments_void" CHECK (
          ("void_reason" IS NULL) = ("voided_at" IS NULL)
          AND ("status" = 'VOIDED' OR "void_reason" IS NULL)
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payments"
        DROP CONSTRAINT "ck_payments_void",
        DROP CONSTRAINT "fk_payments_voided_by",
        DROP COLUMN "voided_by",
        DROP COLUMN "voided_at",
        DROP COLUMN "void_reason"
    `);
    await queryRunner.query(`
      ALTER TABLE "users"
        DROP CONSTRAINT "ck_users_otp_enabled_has_secret",
        DROP COLUMN "otp_recovery_hashes",
        DROP COLUMN "otp_last_step",
        DROP COLUMN "otp_enabled_at",
        DROP COLUMN "otp_secret"
    `);
    await queryRunner.query(`DROP TABLE "password_resets"`);
    await queryRunner.query(`DROP TABLE "sign_in_throttles"`);
    await queryRunner.query(`DROP TABLE "audit_logs"`);
    await queryRunner.query(`DROP FUNCTION "audit_logs_append_only"()`);
  }
}
