import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The designed document theme, and the fields it needs to stay editable
 * (docs/UI_IMPLEMENTATION_PLAN.md §AE).
 *
 * Asked for directly, immediately after §AD shipped: the default document
 * should *look* like a laboratory's letterhead — a coloured header band
 * with the mark and an icon contact list, a watermark behind the body, and
 * an accreditation strip along the foot — and every part of it should be
 * editable by clicking it on the page.
 *
 * Three decisions worth reading before changing anything.
 *
 * 1. **A theme is a layout, not a stylesheet.** `theme` chooses *how* a
 *    `BUILT` band is composed — `CLASSIC` is the typeset block §AD
 *    shipped, `CURVE` is the designed one. It deliberately does not carry
 *    colours or sizes: those are already columns, and a theme that owned
 *    its own palette would be a second place to ask what colour this
 *    laboratory prints in.
 *
 * 2. **`accent_color` is a fourth ink, not a repurposed third.**
 *    `secondary_color` is muted *text* and is read as such by both
 *    renderers. The curve, the icon discs and the badge rules are a brand
 *    accent that is routinely nothing like the muted grey — making one
 *    column serve both would force a laboratory to choose between legible
 *    small print and the colour of its own banding.
 *
 * 3. **The badge slots ship empty.** `CURVE` draws three accreditation
 *    badges because the layout has three; it draws them **only where the
 *    laboratory has written the text**. The design this came from carries
 *    "NABL Accredited" and "ISO 15189:2012 Certified", and shipping those
 *    as defaults would have this software asserting two accreditations on
 *    behalf of every tenant that installs it. A new laboratory sees three
 *    empty slots to fill, in the right places, claiming nothing.
 */
export class DocumentThemes1760025600000 implements MigrationInterface {
  name = "DocumentThemes1760025600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "lab_branding" ADD COLUMN "accent_color" varchar(7)
    `);
    await queryRunner.query(`
      ALTER TABLE "lab_branding"
        ADD CONSTRAINT "ck_lab_branding_accent_color"
          CHECK ("accent_color" IS NULL OR "accent_color" ~ '^#[0-9a-f]{6}$')
    `);

    await queryRunner.query(`
      ALTER TABLE "document_templates"
        ADD COLUMN "theme"               varchar(20) NOT NULL DEFAULT 'CURVE',
        ADD COLUMN "show_body_watermark" boolean     NOT NULL DEFAULT false,
        ADD COLUMN "header_show_website" boolean     NOT NULL DEFAULT true
    `);
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        ADD CONSTRAINT "ck_document_templates_theme"
          CHECK ("theme" IN ('CLASSIC', 'CURVE'))
    `);

    // Every template that already exists keeps the look it was configured
    // with. A tenant that opened §AD's screen and set a 30mm typeset header
    // must not find a curved teal band on its reports because a migration
    // changed the default underneath it — the default is for templates
    // created *after* this, and `DEFAULT 'CURVE'` applies only to inserts.
    await queryRunner.query(`
      UPDATE "document_templates" SET "theme" = 'CLASSIC'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        DROP CONSTRAINT IF EXISTS "ck_document_templates_theme"
    `);
    await queryRunner.query(`
      ALTER TABLE "document_templates"
        DROP COLUMN IF EXISTS "header_show_website",
        DROP COLUMN IF EXISTS "show_body_watermark",
        DROP COLUMN IF EXISTS "theme"
    `);
    await queryRunner.query(`
      ALTER TABLE "lab_branding" DROP CONSTRAINT IF EXISTS "ck_lab_branding_accent_color"
    `);
    await queryRunner.query(`
      ALTER TABLE "lab_branding" DROP COLUMN IF EXISTS "accent_color"
    `);
  }
}
