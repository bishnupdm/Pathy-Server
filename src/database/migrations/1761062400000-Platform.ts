import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Laboratories that sign themselves up, and the people who run the platform
 * (docs/SAAS_PLAN.md §4, docs/DATABASE.md §50).
 *
 * No existing laboratory changes: each keeps its status, keeps reports
 * wherever the server has them, and has no trial.
 */
export class Platform1761062400000 implements MigrationInterface {
  name = "Platform1761062400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "tenants"
        DROP CONSTRAINT "ck_tenants_status",
        ADD CONSTRAINT "ck_tenants_status"
          CHECK ("status" IN ('PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE')),
        ADD COLUMN "reports_included" boolean NOT NULL DEFAULT true,
        ADD COLUMN "trial_ends_at" timestamptz
    `);

    // Their own identities, not `users` rows: an administrator can reset the
    // password of a member of their laboratory, which must never be a way in
    // here.
    await queryRunner.query(`
      CREATE TABLE "platform_operators" (
        "id"            uuid         NOT NULL DEFAULT gen_random_uuid(),
        "email"         varchar(255) NOT NULL,
        "name"          varchar(200) NOT NULL,
        "password_hash" varchar(255) NOT NULL,
        "otp_secret"    varchar(200) NOT NULL,
        "otp_last_step" bigint,
        "status"        varchar(20)  NOT NULL DEFAULT 'ACTIVE',
        "created_at"    timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_operators" PRIMARY KEY ("id"),
        CONSTRAINT "uq_platform_operators_email" UNIQUE ("email"),
        CONSTRAINT "ck_platform_operators_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE'))
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "platform_sessions" (
        "id"          uuid        NOT NULL DEFAULT gen_random_uuid(),
        "operator_id" uuid        NOT NULL,
        "token_hash"  varchar(64) NOT NULL,
        "expires_at"  timestamptz NOT NULL,
        "created_at"  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_sessions" PRIMARY KEY ("id"),
        CONSTRAINT "uq_platform_sessions_token_hash" UNIQUE ("token_hash"),
        CONSTRAINT "fk_platform_sessions_operator" FOREIGN KEY ("operator_id")
          REFERENCES "platform_operators" ("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "platform_audit_logs" (
        "id"          uuid         NOT NULL DEFAULT gen_random_uuid(),
        "operator_id" uuid,
        "actor_name"  varchar(200) NOT NULL,
        "action"      varchar(60)  NOT NULL,
        "tenant_id"   uuid,
        "subject"     varchar(300),
        "detail"      varchar(500),
        "ip_address"  varchar(45),
        "created_at"  timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_audit_logs" PRIMARY KEY ("id"),
        CONSTRAINT "fk_platform_audit_logs_operator" FOREIGN KEY ("operator_id")
          REFERENCES "platform_operators" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_platform_audit_logs_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_platform_audit_logs_created" ON "platform_audit_logs" ("created_at" DESC)`,
    );
    await queryRunner.query(`
      CREATE FUNCTION "platform_audit_logs_append_only"() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'platform_audit_logs is append-only';
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "tr_platform_audit_logs_append_only"
        BEFORE UPDATE OR DELETE ON "platform_audit_logs"
        FOR EACH ROW EXECUTE FUNCTION "platform_audit_logs_append_only"()
    `);

    // A request to open a laboratory, until its email link is opened.
    // `invited_by` is set when an operator made it.
    await queryRunner.query(`
      CREATE TABLE "lab_signups" (
        "id"           uuid         NOT NULL DEFAULT gen_random_uuid(),
        "lab_name"     varchar(180) NOT NULL,
        "owner_name"   varchar(200) NOT NULL,
        "email"        varchar(255) NOT NULL,
        "phone"        varchar(30),
        "token_hash"   varchar(64)  NOT NULL,
        "expires_at"   timestamptz  NOT NULL,
        "invited_by"   uuid,
        "used_at"      timestamptz,
        "cancelled_at" timestamptz,
        "tenant_id"    uuid,
        "created_at"   timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_lab_signups" PRIMARY KEY ("id"),
        CONSTRAINT "uq_lab_signups_token_hash" UNIQUE ("token_hash"),
        CONSTRAINT "fk_lab_signups_invited_by" FOREIGN KEY ("invited_by")
          REFERENCES "platform_operators" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_lab_signups_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_lab_signups_used" CHECK (("used_at" IS NULL) = ("tenant_id" IS NULL)),
        CONSTRAINT "ck_lab_signups_one_end" CHECK ("used_at" IS NULL OR "cancelled_at" IS NULL)
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "lab_signups"`);
    await queryRunner.query(`DROP TABLE "platform_audit_logs"`);
    await queryRunner.query(`DROP FUNCTION "platform_audit_logs_append_only"()`);
    await queryRunner.query(`DROP TABLE "platform_sessions"`);
    await queryRunner.query(`DROP TABLE "platform_operators"`);
    // Waiting for approval means nobody may sign in, and so does this.
    await queryRunner.query(
      `UPDATE "tenants" SET "status" = 'SUSPENDED' WHERE "status" = 'PENDING'`,
    );
    await queryRunner.query(`
      ALTER TABLE "tenants"
        DROP COLUMN "trial_ends_at",
        DROP COLUMN "reports_included",
        DROP CONSTRAINT "ck_tenants_status",
        ADD CONSTRAINT "ck_tenants_status"
          CHECK ("status" IN ('ACTIVE', 'SUSPENDED', 'INACTIVE'))
    `);
  }
}
