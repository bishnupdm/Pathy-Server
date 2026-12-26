import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Two more designs to choose from: `BOLD` and `ELEGANT`
 * (docs/UI_IMPLEMENTATION_PLAN.md §AE.12). No template changes.
 */
export class MoreDesigns1760889600000 implements MigrationInterface {
  name = "MoreDesigns1760889600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        DROP CONSTRAINT "ck_document_templates_theme",
        ADD CONSTRAINT "ck_document_templates_theme"
          CHECK ("theme" IN ('CLASSIC', 'CURVE', 'BOLD', 'ELEGANT'))
    `);
  }

  /** A template on either new design goes back to the first one. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "document_templates" SET "theme" = 'CURVE'
      WHERE "theme" IN ('BOLD', 'ELEGANT')
    `);
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        DROP CONSTRAINT "ck_document_templates_theme",
        ADD CONSTRAINT "ck_document_templates_theme"
          CHECK ("theme" IN ('CLASSIC', 'CURVE'))
    `);
  }
}
