import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A letterhead's own clear space (docs/DATABASE.md §47,
 * docs/UI_IMPLEMENTATION_PLAN.md §AE.10).
 *
 * A full-page letterhead borrowed the header and footer heights, so setting
 * one changed the design kept underneath it. Each figure here is the whole
 * distance from the paper's edge, which is what a ruler on the letterhead
 * reads. Today's letterheads keep the space they had: the band height and
 * the margin together.
 *
 * `design_header_mode` is the header a laboratory returns to when it stops
 * using its letterhead.
 */
export class LetterheadSpace1760803200000 implements MigrationInterface {
  name = "LetterheadSpace1760803200000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        ADD COLUMN "letterhead_top_mm"    numeric(5,1) NOT NULL DEFAULT 50,
        ADD COLUMN "letterhead_bottom_mm" numeric(5,1) NOT NULL DEFAULT 38,
        ADD COLUMN "design_header_mode"   varchar(10)  NOT NULL DEFAULT 'BUILT'
    `);

    // A footer switched off reserved the margin alone.
    await queryRunner.query(`
      UPDATE "document_templates" SET
        "letterhead_top_mm" = "header_height_mm" + "margin_top_mm",
        "letterhead_bottom_mm" = "margin_bottom_mm" +
          CASE WHEN "footer_mode" = 'NONE' AND "header_mode" = 'FULL_PAGE'
               THEN 0 ELSE "footer_height_mm" END,
        "design_header_mode" =
          CASE WHEN "header_mode" <> 'FULL_PAGE' THEN "header_mode"
               WHEN "header_file_id" IS NOT NULL THEN 'UPLOAD'
               ELSE 'BUILT' END
    `);

    // A letterhead can now carry page numbers. One whose footer was off had
    // none and no space for them, so it keeps none.
    await queryRunner.query(`
      UPDATE "document_templates" SET "footer_show_page_numbers" = false
      WHERE "header_mode" = 'FULL_PAGE' AND "footer_mode" = 'NONE'
    `);

    await queryRunner.query(`
      ALTER TABLE "document_templates"
        ADD CONSTRAINT "ck_document_templates_letterhead_space" CHECK (
          "letterhead_top_mm"    BETWEEN 0 AND 120 AND
          "letterhead_bottom_mm" BETWEEN 0 AND 120
        ),
        ADD CONSTRAINT "ck_document_templates_design_header_mode" CHECK (
          "design_header_mode" IN ('NONE', 'BUILT', 'UPLOAD')
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        DROP COLUMN "letterhead_top_mm",
        DROP COLUMN "letterhead_bottom_mm",
        DROP COLUMN "design_header_mode"
    `);
  }
}
