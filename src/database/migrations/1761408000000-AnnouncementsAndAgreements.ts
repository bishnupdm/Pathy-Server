import type { MigrationInterface, QueryRunner } from "typeorm";

const KEPT = ["legal_documents", "legal_acceptances"];

/**
 * Telling laboratories things, and what they agreed to
 * (docs/SAAS_PLAN.md §6, docs/DATABASE.md §53).
 */
export class AnnouncementsAndAgreements1761408000000 implements MigrationInterface {
  name = "AnnouncementsAndAgreements1761408000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "platform_announcements" (
        "id"          uuid          NOT NULL DEFAULT gen_random_uuid(),
        "kind"        varchar(20)   NOT NULL,
        "title"       varchar(120)  NOT NULL,
        "message"     varchar(2000) NOT NULL,
        "tenant_id"   uuid,
        "on_screen"   boolean       NOT NULL,
        "by_email"    boolean       NOT NULL,
        "shows_from"  timestamptz   NOT NULL,
        "shows_until" timestamptz,
        "created_by"  uuid          NOT NULL,
        "created_at"  timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_platform_announcements" PRIMARY KEY ("id"),
        CONSTRAINT "fk_platform_announcements_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_platform_announcements_created_by" FOREIGN KEY ("created_by")
          REFERENCES "platform_operators" ("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_platform_announcements_kind" CHECK ("kind" IN ('NOTICE', 'MAINTENANCE')),
        CONSTRAINT "ck_platform_announcements_somewhere" CHECK ("on_screen" OR "by_email"),
        CONSTRAINT "ck_platform_announcements_until"
          CHECK (NOT "on_screen" OR ("shows_until" IS NOT NULL AND "shows_until" >= "shows_from"))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_platform_announcements_showing" ON "platform_announcements" ("shows_until")
        WHERE "on_screen"
    `);

    await queryRunner.query(`
      ALTER TABLE "platform_emails" ADD COLUMN "announcement_id" uuid
        CONSTRAINT "fk_platform_emails_announcement"
          REFERENCES "platform_announcements" ("id") ON DELETE CASCADE
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_platform_emails_announcement" ON "platform_emails" ("announcement_id")
        WHERE "announcement_id" IS NOT NULL
    `);

    // Every version ever published, word for word: what somebody agreed to has
    // to be there to read years later.
    await queryRunner.query(`
      CREATE TABLE "legal_documents" (
        "id"           uuid         NOT NULL DEFAULT gen_random_uuid(),
        "kind"         varchar(20)  NOT NULL,
        "version"      integer      NOT NULL,
        "summary"      varchar(500) NOT NULL DEFAULT '',
        "body"         text         NOT NULL,
        "published_by" uuid         NOT NULL,
        "published_at" timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_legal_documents" PRIMARY KEY ("id"),
        CONSTRAINT "uq_legal_documents_version" UNIQUE ("kind", "version"),
        CONSTRAINT "fk_legal_documents_published_by" FOREIGN KEY ("published_by")
          REFERENCES "platform_operators" ("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_legal_documents_kind"
          CHECK ("kind" IN ('TERMS', 'PRIVACY', 'DATA_AGREEMENT'))
      )
    `);
    // The name and address are copied: the account behind them can change.
    await queryRunner.query(`
      CREATE TABLE "legal_acceptances" (
        "id"          uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"   uuid         NOT NULL,
        "document_id" uuid         NOT NULL,
        "user_id"     uuid         NOT NULL,
        "name"        varchar(200) NOT NULL,
        "email"       varchar(255) NOT NULL,
        "ip_address"  varchar(45),
        "accepted_at" timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_legal_acceptances" PRIMARY KEY ("id"),
        CONSTRAINT "uq_legal_acceptances_once" UNIQUE ("tenant_id", "document_id"),
        CONSTRAINT "fk_legal_acceptances_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_legal_acceptances_document" FOREIGN KEY ("document_id")
          REFERENCES "legal_documents" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE FUNCTION "refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION '% is never changed', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
      END $$
    `);
    for (const table of KEPT) {
      await queryRunner.query(`
        CREATE TRIGGER "tr_${table}_kept" BEFORE UPDATE OR DELETE ON "${table}"
          FOR EACH ROW EXECUTE FUNCTION "refuse_change"()
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "legal_acceptances"`);
    await queryRunner.query(`DROP TABLE "legal_documents"`);
    await queryRunner.query(`DROP FUNCTION "refuse_change"`);
    await queryRunner.query(`ALTER TABLE "platform_emails" DROP COLUMN "announcement_id"`);
    await queryRunner.query(`DROP TABLE "platform_announcements"`);
  }
}
