import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The size a report's results print in, in pixels (docs/DATABASE.md §47.3,
 * docs/UI_IMPLEMENTATION_PLAN.md §BQ).
 *
 * Every template keeps the size it had, which is 12.7. The server from before
 * this never names the column, so this is run before the new one starts.
 */
export class ReportTextSize1762185600000 implements MigrationInterface {
  name = "ReportTextSize1762185600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        ADD COLUMN "text_size_px" numeric(4,1) NOT NULL DEFAULT 12.7,
        ADD CONSTRAINT "ck_document_templates_text_size"
          CHECK ("text_size_px" BETWEEN 10 AND 18)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "document_templates" DROP COLUMN "text_size_px"`);
  }
}
