import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What a report version says, kept as data and drawn when it is asked for
 * (docs/DATABASE.md §28, §29.1).
 *
 * A version holds `content` or, where it was made before this, the PDF it was
 * made as. Never both, and never neither.
 *
 * `file_contents` is where uploaded pictures are kept, for a server with no
 * disk of its own.
 */
export class ReportContent1761667200000 implements MigrationInterface {
  name = "ReportContent1761667200000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "report_versions"
        ADD COLUMN "content" jsonb,
        ALTER COLUMN "file_id" DROP NOT NULL,
        ADD CONSTRAINT "ck_report_versions_one_source"
          CHECK (("content" IS NULL) <> ("file_id" IS NULL))
    `);

    // The PDF could not be edited without replacing a file. A row can, so the
    // database refuses once the patient has been given what it says.
    await queryRunner.query(`
      CREATE FUNCTION "refuse_released_report_change"() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'A released report version cannot be changed. Amend the report instead.'
          USING ERRCODE = 'restrict_violation';
      END
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "tr_report_versions_released"
        BEFORE UPDATE ON "report_versions"
        FOR EACH ROW WHEN (OLD."released_at" IS NOT NULL)
        EXECUTE FUNCTION "refuse_released_report_change"()
    `);

    await queryRunner.query(`
      CREATE TABLE "file_contents" (
        "storage_key" text        NOT NULL,
        "tenant_id"   uuid        NOT NULL,
        "bytes"       bytea       NOT NULL,
        "created_at"  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_file_contents" PRIMARY KEY ("storage_key"),
        CONSTRAINT "fk_file_contents_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_file_contents_tenant" ON "file_contents" ("tenant_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Refuses while any version has only its content: there is no PDF to go back to.
    await queryRunner.query(`ALTER TABLE "report_versions" ALTER COLUMN "file_id" SET NOT NULL`);
    await queryRunner.query(`DROP TABLE "file_contents"`);
    await queryRunner.query(`DROP TRIGGER "tr_report_versions_released" ON "report_versions"`);
    await queryRunner.query(`DROP FUNCTION "refuse_released_report_change"()`);
    await queryRunner.query(`
      ALTER TABLE "report_versions"
        DROP CONSTRAINT "ck_report_versions_one_source",
        DROP COLUMN "content"
    `);
  }
}
