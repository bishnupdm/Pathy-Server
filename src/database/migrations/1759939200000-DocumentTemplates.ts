import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Document templates — shared branding, per-document layout, and the
 * version an issued financial document is pinned to
 * (docs/UI_IMPLEMENTATION_PLAN.md §AD, docs/DATABASE.md §47).
 *
 * Added by explicit instruction, outside the phase plan. `docs/PHASES.md`
 * names no phase for it and `docs/PRD.md` does not require it, so this is
 * not a Phase 5.1-style gap being closed — it is a feature asked for
 * directly, on the same footing as the bill document (§T) and the reporting
 * register (§U).
 *
 * Five decisions worth reading before changing anything.
 *
 * 1. **Nothing on `branches` moves.** `legal_name`, `accreditation_number`,
 *    `address`, `phone`, `email`, `letterhead_file_id` and `report_footer`
 *    stay exactly where Phase 12.1 put them, and `/settings/report-identity`
 *    keeps writing them. `lab_branding` sits *underneath* as the tenant-wide
 *    default and a branch value wins wherever it is set. A laboratory that
 *    had configured a branch keeps printing what it printed — this migration
 *    changes no existing row and no existing rendering.
 *
 * 2. **Two partial unique indexes, not one.** `branch_id IS NULL` is the
 *    tenant default for a document type; a row with a branch is that
 *    branch's override. Keeping both singular is what lets
 *    `DocumentTemplatesService.resolve` answer "which template applies"
 *    without choosing between candidates — a question with two answers is a
 *    document that looks different depending on which row was read first.
 *
 * 3. **`snapshot` is `jsonb`, and the argument is §25.1's rather than an
 *    analogy to it.** A version is a frozen document read by exactly one
 *    code path to reproduce a rendering; nothing queries it, indexes it or
 *    joins into it. The alternative is a mirror of fifty-odd columns kept in
 *    lockstep for ever, where the first omission rewrites history silently
 *    instead of failing loudly.
 *
 * 4. **`invoices` and `payments` are stamped; `reports` is not.** A report
 *    version already owns its PDF (`report_versions.file_id` is NOT NULL)
 *    and retrieval serves those bytes, so its appearance is already fixed
 *    and a stamp would be a second, weaker answer. A bill is re-rendered
 *    from the ledger by design, so it is the one that needs pinning. Both
 *    columns are nullable because every existing row predates them, and a
 *    null means "render with whatever applies now" — the behaviour those
 *    rows have had all along.
 *
 * 5. **The `files` CHECK is widened, not replaced.** Three new kinds join
 *    the three that exist. A CHECK rather than a lookup table for the same
 *    reason the original has one: the set is a property of this software.
 */
export class DocumentTemplates1759939200000 implements MigrationInterface {
  name = "DocumentTemplates1759939200000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ---------------------------------------------------------- files CHECK
    await queryRunner.query(`
      ALTER TABLE "files" DROP CONSTRAINT IF EXISTS "ck_files_entity_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "files" ADD CONSTRAINT "ck_files_entity_type" CHECK ("entity_type" IN (
        'BRANCH_LETTERHEAD', 'SIGNATORY_SIGNATURE', 'REPORT',
        'TENANT_LOGO', 'DOCUMENT_HEADER', 'DOCUMENT_FOOTER'
      ))
    `);

    // ---------------------------------------------------------- lab_branding
    await queryRunner.query(`
      CREATE TABLE "lab_branding" (
        "id"                     uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"              uuid         NOT NULL,
        "name"                   varchar(200),
        "tagline"                varchar(200),
        "logo_file_id"           uuid,
        "secondary_logo_file_id" uuid,
        "registration_number"    varchar(100),
        "phone"                  varchar(60),
        "email"                  varchar(255),
        "address"                text,
        "website"                varchar(255),
        "primary_color"          varchar(7),
        "secondary_color"        varchar(7),
        "text_color"             varchar(7),
        "font_family"            varchar(20)  NOT NULL DEFAULT 'HELVETICA',
        "version"                integer      NOT NULL DEFAULT 1,
        "created_at"             timestamptz  NOT NULL DEFAULT now(),
        "updated_at"             timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_lab_branding" PRIMARY KEY ("id"),
        CONSTRAINT "fk_lab_branding_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_lab_branding_logo" FOREIGN KEY ("logo_file_id", "tenant_id")
          REFERENCES "files" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_lab_branding_secondary_logo"
          FOREIGN KEY ("secondary_logo_file_id", "tenant_id")
          REFERENCES "files" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "ck_lab_branding_font" CHECK ("font_family" IN (
          'HELVETICA', 'ARIAL', 'TIMES', 'GEORGIA', 'SYSTEM'
        )),
        -- Six lower-case hex digits and nothing else. The value is
        -- interpolated into a stylesheet a browser renders, and the set of
        -- strings CSS accepts in that position is much wider than the set
        -- that is a colour.
        CONSTRAINT "ck_lab_branding_primary_color"
          CHECK ("primary_color" IS NULL OR "primary_color" ~ '^#[0-9a-f]{6}$'),
        CONSTRAINT "ck_lab_branding_secondary_color"
          CHECK ("secondary_color" IS NULL OR "secondary_color" ~ '^#[0-9a-f]{6}$'),
        CONSTRAINT "ck_lab_branding_text_color"
          CHECK ("text_color" IS NULL OR "text_color" ~ '^#[0-9a-f]{6}$'),
        CONSTRAINT "uq_lab_branding_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // One row per tenant. This is a singleton, not a list: a second row
    // would be a second answer to "who is this laboratory".
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_lab_branding_tenant" ON "lab_branding" ("tenant_id")
    `);

    // ----------------------------------------------------- document_templates
    await queryRunner.query(`
      CREATE TABLE "document_templates" (
        "id"                        uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"                 uuid          NOT NULL,
        "branch_id"                 uuid,
        "document_type"             varchar(20)   NOT NULL,
        "name"                      varchar(120)  NOT NULL,
        "status"                    varchar(20)   NOT NULL DEFAULT 'ACTIVE',

        "page_size"                 varchar(4)    NOT NULL DEFAULT 'A4',
        "margin_top_mm"             numeric(5,1)  NOT NULL DEFAULT 12,
        "margin_right_mm"           numeric(5,1)  NOT NULL DEFAULT 12,
        "margin_bottom_mm"          numeric(5,1)  NOT NULL DEFAULT 12,
        "margin_left_mm"            numeric(5,1)  NOT NULL DEFAULT 12,

        "header_mode"               varchar(10)   NOT NULL DEFAULT 'BUILT',
        "header_file_id"            uuid,
        "header_height_mm"          numeric(5,1)  NOT NULL DEFAULT 30,
        "header_fit"                varchar(10)   NOT NULL DEFAULT 'CONTAIN',
        "header_align"              varchar(10)   NOT NULL DEFAULT 'CENTER',
        "header_layout"             varchar(20)   NOT NULL DEFAULT 'LOGO_LEFT',
        "header_show_logo"          boolean       NOT NULL DEFAULT true,
        "header_show_tagline"       boolean       NOT NULL DEFAULT true,
        "header_show_contact"       boolean       NOT NULL DEFAULT true,
        "header_show_address"       boolean       NOT NULL DEFAULT true,
        "header_repeat"             boolean       NOT NULL DEFAULT true,
        "header_rule"               boolean       NOT NULL DEFAULT true,

        "footer_mode"               varchar(10)   NOT NULL DEFAULT 'BUILT',
        "footer_file_id"            uuid,
        "footer_height_mm"          numeric(5,1)  NOT NULL DEFAULT 18,
        "footer_fit"                varchar(10)   NOT NULL DEFAULT 'CONTAIN',
        "footer_align"              varchar(10)   NOT NULL DEFAULT 'CENTER',
        "footer_show_contact"       boolean       NOT NULL DEFAULT false,
        "footer_show_page_numbers"  boolean       NOT NULL DEFAULT true,
        "footer_repeat"             boolean       NOT NULL DEFAULT true,
        "footer_rule"               boolean       NOT NULL DEFAULT true,
        -- Every one of these is null until the laboratory writes it. A
        -- default accreditation line would have this software asserting a
        -- certification on behalf of a laboratory that may not hold one.
        "footer_accreditation_text" varchar(300),
        "footer_certification_text" varchar(300),
        "footer_registration_text"  varchar(300),
        "footer_disclaimer_text"    text,
        "footer_thank_you_text"     varchar(300),

        "title"                     varchar(120),
        "show_barcode"              boolean       NOT NULL DEFAULT true,
        "show_referring_doctor"     boolean       NOT NULL DEFAULT true,
        "show_patient_contact"      boolean       NOT NULL DEFAULT false,
        "show_units"                boolean       NOT NULL DEFAULT true,
        "show_reference_ranges"     boolean       NOT NULL DEFAULT true,
        "show_abnormal_flags"       boolean       NOT NULL DEFAULT true,
        "show_method"               boolean       NOT NULL DEFAULT true,
        "show_specimen"             boolean       NOT NULL DEFAULT true,
        "show_timeline"             boolean       NOT NULL DEFAULT true,
        "show_signatures"           boolean       NOT NULL DEFAULT true,
        "signature_height_mm"       numeric(5,1)  NOT NULL DEFAULT 26,
        "show_department_totals"    boolean       NOT NULL DEFAULT true,
        "show_payment_history"      boolean       NOT NULL DEFAULT true,
        "show_amount_in_words"      boolean       NOT NULL DEFAULT true,
        "show_balance_due"          boolean       NOT NULL DEFAULT true,
        "show_received_by"          boolean       NOT NULL DEFAULT true,
        "body_note"                 text,
        "disclaimer"                text,

        "version"                   integer       NOT NULL DEFAULT 1,
        "created_at"                timestamptz   NOT NULL DEFAULT now(),
        "updated_at"                timestamptz   NOT NULL DEFAULT now(),

        CONSTRAINT "pk_document_templates" PRIMARY KEY ("id"),
        CONSTRAINT "fk_document_templates_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_document_templates_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_document_templates_header" FOREIGN KEY ("header_file_id", "tenant_id")
          REFERENCES "files" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_document_templates_footer" FOREIGN KEY ("footer_file_id", "tenant_id")
          REFERENCES "files" ("id", "tenant_id") ON DELETE RESTRICT,

        CONSTRAINT "ck_document_templates_type" CHECK ("document_type" IN (
          'REPORT', 'INVOICE', 'RECEIPT'
        )),
        CONSTRAINT "ck_document_templates_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "ck_document_templates_name" CHECK (length(btrim("name")) > 0),
        CONSTRAINT "ck_document_templates_page_size" CHECK ("page_size" IN ('A4', 'A5')),
        CONSTRAINT "ck_document_templates_header_mode" CHECK ("header_mode" IN (
          'NONE', 'BUILT', 'UPLOAD'
        )),
        CONSTRAINT "ck_document_templates_footer_mode" CHECK ("footer_mode" IN (
          'NONE', 'BUILT', 'UPLOAD'
        )),
        CONSTRAINT "ck_document_templates_header_fit" CHECK ("header_fit" IN (
          'CONTAIN', 'COVER', 'FILL'
        )),
        CONSTRAINT "ck_document_templates_footer_fit" CHECK ("footer_fit" IN (
          'CONTAIN', 'COVER', 'FILL'
        )),
        CONSTRAINT "ck_document_templates_header_align" CHECK ("header_align" IN (
          'LEFT', 'CENTER', 'RIGHT'
        )),
        CONSTRAINT "ck_document_templates_footer_align" CHECK ("footer_align" IN (
          'LEFT', 'CENTER', 'RIGHT'
        )),
        CONSTRAINT "ck_document_templates_header_layout" CHECK ("header_layout" IN (
          'LOGO_LEFT', 'LOGO_CENTER', 'LOGO_RIGHT'
        )),
        -- Bounded at both ends because both ends are failures a preview
        -- does not make obvious: a 2mm band cannot hold a logo, and an 80mm
        -- one leaves no room for results on the first page.
        CONSTRAINT "ck_document_templates_header_height"
          CHECK ("header_height_mm" >= 0 AND "header_height_mm" <= 80),
        CONSTRAINT "ck_document_templates_footer_height"
          CHECK ("footer_height_mm" >= 0 AND "footer_height_mm" <= 80),
        CONSTRAINT "ck_document_templates_signature_height"
          CHECK ("signature_height_mm" >= 0 AND "signature_height_mm" <= 80),
        CONSTRAINT "ck_document_templates_margins" CHECK (
          "margin_top_mm"    BETWEEN 3 AND 40 AND
          "margin_right_mm"  BETWEEN 3 AND 40 AND
          "margin_bottom_mm" BETWEEN 3 AND 40 AND
          "margin_left_mm"   BETWEEN 3 AND 40
        ),
        -- An UPLOAD band with no image would reserve space and paint
        -- nothing, which is NONE wearing another name and a preview that
        -- lies about why the page is empty.
        CONSTRAINT "ck_document_templates_header_upload_has_file" CHECK (
          "header_mode" <> 'UPLOAD' OR "header_file_id" IS NOT NULL
        ),
        CONSTRAINT "ck_document_templates_footer_upload_has_file" CHECK (
          "footer_mode" <> 'UPLOAD' OR "footer_file_id" IS NOT NULL
        ),
        CONSTRAINT "uq_document_templates_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_document_templates_tenant" ON "document_templates" ("tenant_id")
    `);
    // One default per document type...
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_document_templates_default"
        ON "document_templates" ("tenant_id", "document_type")
        WHERE "branch_id" IS NULL
    `);
    // ...and at most one override per branch per document type.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_document_templates_branch"
        ON "document_templates" ("tenant_id", "branch_id", "document_type")
        WHERE "branch_id" IS NOT NULL
    `);

    // --------------------------------------------- document_template_versions
    await queryRunner.query(`
      CREATE TABLE "document_template_versions" (
        "id"             uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"      uuid         NOT NULL,
        "template_id"    uuid         NOT NULL,
        "version_number" integer      NOT NULL,
        "snapshot"       jsonb        NOT NULL,
        "created_by"     uuid,
        "created_at"     timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_document_template_versions" PRIMARY KEY ("id"),
        CONSTRAINT "fk_document_template_versions_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_document_template_versions_template"
          FOREIGN KEY ("template_id", "tenant_id")
          REFERENCES "document_templates" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_document_template_versions_author" FOREIGN KEY ("created_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_document_template_versions_number" CHECK ("version_number" >= 1),
        CONSTRAINT "uq_document_template_versions_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_document_template_versions_number"
        ON "document_template_versions" ("template_id", "version_number")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_document_template_versions_tenant"
        ON "document_template_versions" ("tenant_id")
    `);
    // "The version in force for this template" — the read that stamps an
    // invoice, on the hot path of raising one.
    await queryRunner.query(`
      CREATE INDEX "ix_document_template_versions_latest"
        ON "document_template_versions" ("tenant_id", "template_id", "version_number" DESC)
    `);

    // ------------------------------------------------ the stamp on a document
    await queryRunner.query(`
      ALTER TABLE "invoices" ADD COLUMN "template_version_id" uuid
    `);
    await queryRunner.query(`
      ALTER TABLE "invoices"
        ADD CONSTRAINT "fk_invoices_template_version"
          FOREIGN KEY ("template_version_id", "tenant_id")
          REFERENCES "document_template_versions" ("id", "tenant_id") ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      ALTER TABLE "payments" ADD COLUMN "template_version_id" uuid
    `);
    await queryRunner.query(`
      ALTER TABLE "payments"
        ADD CONSTRAINT "fk_payments_template_version"
          FOREIGN KEY ("template_version_id", "tenant_id")
          REFERENCES "document_template_versions" ("id", "tenant_id") ON DELETE RESTRICT
    `);
  }

  /** Reverse order, so every dependant is gone before what it depends on. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "fk_payments_template_version"
    `);
    await queryRunner.query(`
      ALTER TABLE "payments" DROP COLUMN IF EXISTS "template_version_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "fk_invoices_template_version"
    `);
    await queryRunner.query(`
      ALTER TABLE "invoices" DROP COLUMN IF EXISTS "template_version_id"
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "document_template_versions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "document_templates"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "lab_branding"`);

    await queryRunner.query(`
      ALTER TABLE "files" DROP CONSTRAINT IF EXISTS "ck_files_entity_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "files" ADD CONSTRAINT "ck_files_entity_type" CHECK ("entity_type" IN (
        'BRANCH_LETTERHEAD', 'SIGNATORY_SIGNATURE', 'REPORT'
      ))
    `);
  }
}
