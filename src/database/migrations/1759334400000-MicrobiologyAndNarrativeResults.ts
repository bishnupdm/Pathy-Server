import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Microbiology and narrative results (docs/PHASES.md Phases 11.3 and 11.4,
 * docs/DATABASE.md §25.1, §25.2).
 *
 * §17 puts it plainly: **one lifecycle, three result shapes**. A
 * quantitative parameter, a susceptibility grid and a histopathology
 * narrative are not the same record and must not be forced into one table.
 * So there are three tables, and every one of them carries the same
 * lifecycle columns — `status`, `version`, `entered_by`, `verified_by`,
 * `verified_at` — under the same CHECK constraints `results` already
 * carries, because the rules about who may sign what do not vary by
 * discipline.
 *
 * Five decisions here are worth reading before changing anything.
 *
 * 1. **A `test_parameters` row cannot express a susceptibility grid**, and
 *    the phase says not to try. An isolate is a row, an antibiotic is a
 *    column, and the cell between them carries an interpretation and
 *    sometimes an MIC. That is two levels of children, not a list of
 *    name-value pairs.
 *
 * 2. **`micro_result_versions.isolates` is `jsonb`** — the only JSON column
 *    in this schema, and here for a reason the other two version tables do
 *    not have. What a culture *said* is the whole grid, so a version row
 *    that carried only the header would not record what was superseded.
 *    The alternative was two more child tables per version, joined by
 *    nothing and read by nothing: the history is read as a document, in an
 *    audit or a "what changed", never filtered by organism or antibiotic,
 *    and a released report is reproduced from the PDF Phase 12.1 stores
 *    rather than by re-querying this. The snapshot is built by the server
 *    from rows it has just read back; no client input reaches it.
 *
 * 3. **MIC is text, not NUMERIC.** It is reported as `≤0.5`, `>16`, `2` —
 *    the inequality is part of the measurement, and no arithmetic is ever
 *    done on it. This is not the money rule being bent; it is a value that
 *    is not a number.
 *
 * 4. **A narrative result is four text columns**, matching
 *    `narrative_templates` field for field (§16.1) so a template drops in
 *    with no mapping step. Plain text with explicit paragraph breaks, never
 *    rich-text markup: a released report has to render identically years
 *    later, and an editor's markup is not a stable format to promise that
 *    against.
 *
 * 5. **`order_item_results` is a view over all three.** The worklist, the
 *    dashboard and order completion all ask one question — what has been
 *    reported against this ordered test, and how far has it got — and
 *    before this migration they asked it of `results` alone. Three copies
 *    of that question, one per discipline, is how a worklist comes to
 *    disagree with the dashboard. One view, and every caller keeps the
 *    predicate it already had.
 */
export class MicrobiologyAndNarrativeResults1759334400000 implements MigrationInterface {
  name = "MicrobiologyAndNarrativeResults1759334400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ---------------------------------------------------------- micro_results
    await queryRunner.query(`
      CREATE TABLE "micro_results" (
        "id"             uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"      uuid          NOT NULL,
        "branch_id"      uuid          NOT NULL,
        "order_item_id"  uuid          NOT NULL,
        "sample_id"      uuid,
        "culture_result" varchar(20),
        "colony_count"   varchar(100),
        "note"           text,
        "status"         varchar(20)   NOT NULL DEFAULT 'DRAFT',
        "version"        integer       NOT NULL DEFAULT 1,
        "entered_by"     uuid,
        "verified_by"    uuid,
        "verified_at"    timestamptz,
        "created_at"     timestamptz   NOT NULL DEFAULT now(),
        "updated_at"     timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_micro_results" PRIMARY KEY ("id"),
        CONSTRAINT "ck_micro_results_status" CHECK ("status" IN (
          'DRAFT', 'SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED', 'RELEASED'
        )),
        CONSTRAINT "ck_micro_results_culture" CHECK ("culture_result" IS NULL OR "culture_result" IN (
          'NO_GROWTH', 'GROWTH', 'MIXED_GROWTH'
        )),
        CONSTRAINT "ck_micro_results_version_positive" CHECK ("version" >= 1),
        -- A draft may say nothing at all — that is what a draft is for.
        -- Anything past it has been stated, and a submitted culture that
        -- has not said whether anything grew is a blank line on a report.
        CONSTRAINT "ck_micro_results_submitted_has_value" CHECK (
          "status" = 'DRAFT' OR "culture_result" IS NOT NULL
        ),
        CONSTRAINT "ck_micro_results_verified_pair" CHECK (
          ("verified_by" IS NULL) = ("verified_at" IS NULL)
        ),
        CONSTRAINT "ck_micro_results_verified_matches_status" CHECK (
          ("status" IN ('VERIFIED', 'RELEASED')) = ("verified_by" IS NOT NULL)
        ),
        CONSTRAINT "fk_micro_results_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_micro_results_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_micro_results_order_item" FOREIGN KEY ("order_item_id", "tenant_id")
          REFERENCES "order_items" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_micro_results_sample" FOREIGN KEY ("sample_id", "tenant_id")
          REFERENCES "samples" ("id", "tenant_id") ON DELETE RESTRICT,
        -- The specimen must be one that actually carried this test, exactly
        -- as §25 requires of a quantitative result. A null sample_id skips
        -- the check (MATCH SIMPLE), which is right for a test needing none.
        CONSTRAINT "fk_micro_results_sample_item" FOREIGN KEY ("sample_id", "order_item_id")
          REFERENCES "sample_items" ("sample_id", "order_item_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_micro_results_entered_by" FOREIGN KEY ("entered_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_micro_results_verified_by" FOREIGN KEY ("verified_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_micro_results_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // One culture per ordered test. The unit of entry is the ordered test
    // (docs/API.md §17), and a second sheet for one line is how a report
    // ends up printing two contradictory cultures for one specimen.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_micro_results_order_item" ON "micro_results" ("order_item_id")
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_micro_results_tenant" ON "micro_results" ("tenant_id")`,
    );
    await queryRunner.query(`
      CREATE INDEX "ix_micro_results_branch_status"
        ON "micro_results" ("tenant_id", "branch_id", "status", "created_at" DESC)
    `);

    // ------------------------------------------------- micro_result_versions
    await queryRunner.query(`
      CREATE TABLE "micro_result_versions" (
        "id"              uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"       uuid          NOT NULL,
        "micro_result_id" uuid          NOT NULL,
        "version_number"  integer       NOT NULL,
        "culture_result"  varchar(20),
        "colony_count"    varchar(100),
        "note"            text,
        -- The grid as it stood, frozen. See the note at the head of this file.
        "isolates"        jsonb         NOT NULL DEFAULT '[]'::jsonb,
        "status"          varchar(20)   NOT NULL,
        "reason"          text,
        "created_by"      uuid,
        "created_at"      timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_micro_result_versions" PRIMARY KEY ("id"),
        CONSTRAINT "ck_micro_result_versions_number_positive" CHECK ("version_number" >= 1),
        CONSTRAINT "ck_micro_result_versions_status" CHECK ("status" IN (
          'DRAFT', 'SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED', 'RELEASED'
        )),
        CONSTRAINT "ck_micro_result_versions_isolates_array" CHECK (
          jsonb_typeof("isolates") = 'array'
        ),
        CONSTRAINT "fk_micro_result_versions_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        -- RESTRICT, not CASCADE: the history is why the table exists.
        CONSTRAINT "fk_micro_result_versions_result" FOREIGN KEY ("micro_result_id", "tenant_id")
          REFERENCES "micro_results" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_micro_result_versions_created_by" FOREIGN KEY ("created_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_micro_result_versions_result_number"
        ON "micro_result_versions" ("micro_result_id", "version_number")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_micro_result_versions_tenant" ON "micro_result_versions" ("tenant_id")
    `);

    // --------------------------------------------------------- micro_isolates
    await queryRunner.query(`
      CREATE TABLE "micro_isolates" (
        "id"              uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"       uuid          NOT NULL,
        "micro_result_id" uuid          NOT NULL,
        "organism_id"     uuid          NOT NULL,
        "colony_count"    varchar(100),
        "note"            text,
        "display_order"   integer       NOT NULL DEFAULT 0,
        "created_at"      timestamptz   NOT NULL DEFAULT now(),
        "updated_at"      timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_micro_isolates" PRIMARY KEY ("id"),
        CONSTRAINT "fk_micro_isolates_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        -- CASCADE here, unlike the version table: an isolate is part of the
        -- culture rather than a record of it, and nothing may delete a
        -- micro_result that has a version row anyway.
        CONSTRAINT "fk_micro_isolates_result" FOREIGN KEY ("micro_result_id", "tenant_id")
          REFERENCES "micro_results" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_micro_isolates_organism" FOREIGN KEY ("organism_id", "tenant_id")
          REFERENCES "organisms" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "uq_micro_isolates_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // "One row per isolated organism" (docs/PHASES.md Phase 11.3): the same
    // organism twice on one culture is a data-entry slip, not two isolates.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_micro_isolates_result_organism"
        ON "micro_isolates" ("micro_result_id", "organism_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_micro_isolates_tenant" ON "micro_isolates" ("tenant_id")
    `);

    // -------------------------------------------------- micro_susceptibilities
    await queryRunner.query(`
      CREATE TABLE "micro_susceptibilities" (
        "id"               uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"        uuid          NOT NULL,
        "micro_isolate_id" uuid          NOT NULL,
        "antibiotic_id"    uuid          NOT NULL,
        "interpretation"   varchar(20)   NOT NULL,
        -- Minimum inhibitory concentration, where one was measured. Text,
        -- not NUMERIC: "≤0.5" and ">16" are how an MIC is reported and the
        -- inequality is part of the value. Nothing computes with it.
        "mic"              varchar(50),
        "created_at"       timestamptz   NOT NULL DEFAULT now(),
        "updated_at"       timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_micro_susceptibilities" PRIMARY KEY ("id"),
        CONSTRAINT "ck_micro_susceptibilities_interpretation" CHECK ("interpretation" IN (
          'SUSCEPTIBLE', 'INTERMEDIATE', 'RESISTANT'
        )),
        CONSTRAINT "fk_micro_susceptibilities_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_micro_susceptibilities_isolate" FOREIGN KEY ("micro_isolate_id", "tenant_id")
          REFERENCES "micro_isolates" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_micro_susceptibilities_antibiotic" FOREIGN KEY ("antibiotic_id", "tenant_id")
          REFERENCES "antibiotics" ("id", "tenant_id") ON DELETE RESTRICT
      )
    `);
    // One cell per isolate-and-antibiotic. The grid has no room for two
    // answers about one drug.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_micro_susceptibilities_isolate_antibiotic"
        ON "micro_susceptibilities" ("micro_isolate_id", "antibiotic_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_micro_susceptibilities_tenant" ON "micro_susceptibilities" ("tenant_id")
    `);

    // ------------------------------------------------------ narrative_results
    await queryRunner.query(`
      CREATE TABLE "narrative_results" (
        "id"                uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"         uuid          NOT NULL,
        "branch_id"         uuid          NOT NULL,
        "order_item_id"     uuid          NOT NULL,
        "sample_id"         uuid,
        "gross_description" text,
        "microscopy"        text,
        "impression"        text,
        "note"              text,
        "status"            varchar(20)   NOT NULL DEFAULT 'DRAFT',
        "version"           integer       NOT NULL DEFAULT 1,
        "entered_by"        uuid,
        "verified_by"       uuid,
        "verified_at"       timestamptz,
        "created_at"        timestamptz   NOT NULL DEFAULT now(),
        "updated_at"        timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_narrative_results" PRIMARY KEY ("id"),
        CONSTRAINT "ck_narrative_results_status" CHECK ("status" IN (
          'DRAFT', 'SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED', 'RELEASED'
        )),
        CONSTRAINT "ck_narrative_results_version_positive" CHECK ("version" >= 1),
        -- The impression is the diagnosis; a submitted narrative without
        -- one is a report that says nothing a clinician can act on. The
        -- other three sections are genuinely optional — a cytology report
        -- with no gross description is ordinary.
        CONSTRAINT "ck_narrative_results_submitted_has_impression" CHECK (
          "status" = 'DRAFT' OR length(btrim(COALESCE("impression", ''))) > 0
        ),
        CONSTRAINT "ck_narrative_results_verified_pair" CHECK (
          ("verified_by" IS NULL) = ("verified_at" IS NULL)
        ),
        CONSTRAINT "ck_narrative_results_verified_matches_status" CHECK (
          ("status" IN ('VERIFIED', 'RELEASED')) = ("verified_by" IS NOT NULL)
        ),
        CONSTRAINT "fk_narrative_results_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_narrative_results_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_narrative_results_order_item" FOREIGN KEY ("order_item_id", "tenant_id")
          REFERENCES "order_items" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_narrative_results_sample" FOREIGN KEY ("sample_id", "tenant_id")
          REFERENCES "samples" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_narrative_results_sample_item" FOREIGN KEY ("sample_id", "order_item_id")
          REFERENCES "sample_items" ("sample_id", "order_item_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_narrative_results_entered_by" FOREIGN KEY ("entered_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_narrative_results_verified_by" FOREIGN KEY ("verified_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_narrative_results_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_narrative_results_order_item"
        ON "narrative_results" ("order_item_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_narrative_results_tenant" ON "narrative_results" ("tenant_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_narrative_results_branch_status"
        ON "narrative_results" ("tenant_id", "branch_id", "status", "created_at" DESC)
    `);

    // ---------------------------------------------- narrative_result_versions
    await queryRunner.query(`
      CREATE TABLE "narrative_result_versions" (
        "id"                  uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"           uuid          NOT NULL,
        "narrative_result_id" uuid          NOT NULL,
        "version_number"      integer       NOT NULL,
        "gross_description"   text,
        "microscopy"          text,
        "impression"          text,
        "note"                text,
        "status"              varchar(20)   NOT NULL,
        "reason"              text,
        "created_by"          uuid,
        "created_at"          timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_narrative_result_versions" PRIMARY KEY ("id"),
        CONSTRAINT "ck_narrative_result_versions_number_positive" CHECK ("version_number" >= 1),
        CONSTRAINT "ck_narrative_result_versions_status" CHECK ("status" IN (
          'DRAFT', 'SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED', 'RELEASED'
        )),
        CONSTRAINT "fk_narrative_result_versions_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_narrative_result_versions_result"
          FOREIGN KEY ("narrative_result_id", "tenant_id")
          REFERENCES "narrative_results" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_narrative_result_versions_created_by" FOREIGN KEY ("created_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_narrative_result_versions_result_number"
        ON "narrative_result_versions" ("narrative_result_id", "version_number")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_narrative_result_versions_tenant"
        ON "narrative_result_versions" ("tenant_id")
    `);

    // ---------------------------------------------------- order_item_results
    //
    // Every result on an ordered test, whatever shape it takes. The
    // worklist, the dashboard and order completion each ask the same two
    // questions of it — what status has been reached, and has anything
    // actually been said — and all three asked them of `results` alone
    // before microbiology and narrative existed.
    //
    // `has_value` is what separates a blank draft from work in progress,
    // and each discipline answers it in its own terms: a measured value, a
    // plate that has been read, an impression that has been written.
    await queryRunner.query(`
      CREATE VIEW "order_item_results" AS
        SELECT "tenant_id",
               "order_item_id",
               "id",
               "status",
               "verified_at",
               ("value_numeric" IS NOT NULL OR "value_text" IS NOT NULL) AS "has_value"
          FROM "results"
        UNION ALL
        SELECT "tenant_id",
               "order_item_id",
               "id",
               "status",
               "verified_at",
               ("culture_result" IS NOT NULL) AS "has_value"
          FROM "micro_results"
        UNION ALL
        SELECT "tenant_id",
               "order_item_id",
               "id",
               "status",
               "verified_at",
               (
                 length(btrim(COALESCE("gross_description", ''))) > 0
                 OR length(btrim(COALESCE("microscopy", ''))) > 0
                 OR length(btrim(COALESCE("impression", ''))) > 0
                 OR length(btrim(COALESCE("note", ''))) > 0
               ) AS "has_value"
          FROM "narrative_results"
    `);
  }

  /** Reverse order, so every dependant is gone before what it depends on. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP VIEW IF EXISTS "order_item_results"`);

    for (const table of [
      "narrative_result_versions",
      "narrative_results",
      "micro_susceptibilities",
      "micro_isolates",
      "micro_result_versions",
      "micro_results",
    ]) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
    }
  }
}
