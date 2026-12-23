import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A whole-page letterhead, uploaded as one image
 * (docs/UI_IMPLEMENTATION_PLAN.md §AF).
 *
 * Asked for directly, after a competitor's letterhead screen was put
 * beside ours. Theirs takes **one A4 image** — head, watermark and foot in
 * a single file — and asks only where the body may start and stop. Ours
 * took two images, one per band, and made a laboratory with existing
 * artwork slice it in half before it could use it.
 *
 * Three decisions worth reading.
 *
 * 1. **A fourth header mode, not a fourth template type.** `FULL_PAGE`
 *    sits beside `NONE`, `BUILT` and `UPLOAD` because it answers the same
 *    question — how the head of this document is produced — and because a
 *    laboratory switching between them must not lose what it configured
 *    for the others. The designed theme's text, colours and claims stay in
 *    their columns, unread, until it switches back.
 *
 * 2. **Its own column.** `page_image_file_id` rather than reusing
 *    `header_file_id`: this artwork is not a header, it is the page. A
 *    laboratory that has both an uploaded header *and* a full-page
 *    letterhead keeps both, and `band=HEADER` keeps meaning the band.
 *
 * 3. **The heights stop being bands and become margins.** Under
 *    `FULL_PAGE` nothing is drawn into `header_height_mm` and
 *    `footer_height_mm` — the artwork already carries whatever goes there.
 *    They reserve the space so body text cannot run over it, which is
 *    exactly what the competitor's "header height / footer height" do.
 */
export class FullPageLetterhead1760112000000 implements MigrationInterface {
  name = "FullPageLetterhead1760112000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "files" DROP CONSTRAINT IF EXISTS "ck_files_entity_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "files" ADD CONSTRAINT "ck_files_entity_type" CHECK ("entity_type" IN (
        'BRANCH_LETTERHEAD', 'SIGNATORY_SIGNATURE', 'REPORT',
        'TENANT_LOGO', 'DOCUMENT_HEADER', 'DOCUMENT_FOOTER', 'DOCUMENT_PAGE'
      ))
    `);

    await queryRunner.query(`
      ALTER TABLE "document_templates" ADD COLUMN "page_image_file_id" uuid
    `);
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        ADD CONSTRAINT "fk_document_templates_page_image"
          FOREIGN KEY ("page_image_file_id", "tenant_id")
          REFERENCES "files" ("id", "tenant_id") ON DELETE RESTRICT
    `);

    await queryRunner.query(`
      ALTER TABLE "document_templates"
        DROP CONSTRAINT IF EXISTS "ck_document_templates_header_mode"
    `);
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        ADD CONSTRAINT "ck_document_templates_header_mode" CHECK ("header_mode" IN (
          'NONE', 'BUILT', 'UPLOAD', 'FULL_PAGE'
        ))
    `);

    // A mode that paints nothing is `NONE` wearing another name, and a
    // preview that lies about why the page is empty.
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        ADD CONSTRAINT "ck_document_templates_full_page_has_image" CHECK (
          "header_mode" <> 'FULL_PAGE' OR "page_image_file_id" IS NOT NULL
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        DROP CONSTRAINT IF EXISTS "ck_document_templates_full_page_has_image"
    `);
    // Anything left on the retired mode goes back to the typeset head, so
    // the CHECK below cannot refuse rows that were valid a moment ago.
    await queryRunner.query(`
      UPDATE "document_templates" SET "header_mode" = 'BUILT' WHERE "header_mode" = 'FULL_PAGE'
    `);
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        DROP CONSTRAINT IF EXISTS "ck_document_templates_header_mode"
    `);
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        ADD CONSTRAINT "ck_document_templates_header_mode" CHECK ("header_mode" IN (
          'NONE', 'BUILT', 'UPLOAD'
        ))
    `);
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        DROP CONSTRAINT IF EXISTS "fk_document_templates_page_image"
    `);
    await queryRunner.query(`
      ALTER TABLE "document_templates" DROP COLUMN IF EXISTS "page_image_file_id"
    `);

    await queryRunner.query(`
      ALTER TABLE "files" DROP CONSTRAINT IF EXISTS "ck_files_entity_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "files" ADD CONSTRAINT "ck_files_entity_type" CHECK ("entity_type" IN (
        'BRANCH_LETTERHEAD', 'SIGNATORY_SIGNATURE', 'REPORT',
        'TENANT_LOGO', 'DOCUMENT_HEADER', 'DOCUMENT_FOOTER'
      ))
    `);
  }
}
