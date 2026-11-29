import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Results, their version history and critical-value acknowledgements
 * (docs/PHASES.md Phase 11.2, docs/DATABASE.md §25, §26, §26.1).
 *
 * Written by hand like every migration here: composite foreign keys,
 * generated columns and CHECK constraints are all invisible to
 * `migration:generate` (see README.md).
 *
 * Four decisions in this file are worth reading before changing anything.
 *
 * 1. **`value` is two columns.** §25 lists one. A parameter's `data_type`
 *    is `NUMERIC`, `TEXT`, `OPTION` or `BOOLEAN`, and a single text column
 *    would mean every flag comparison, every delta and every calculated
 *    parameter casting user-entered text to numeric at the moment a
 *    technician is waiting — where a stray character is an error thrown
 *    mid-transaction rather than a value refused at the door. So a numeric
 *    value lands in `value_numeric` as NUMERIC and everything else in
 *    `value_text`, with a CHECK refusing both at once. The API keeps §25's
 *    single `value` on the wire.
 *
 * 2. **The reference range is pointed at, not copied.** Templates are
 *    copied into a result because somebody may edit a template
 *    (docs/DATABASE.md §16.1). Ranges are the opposite: they are versioned
 *    and time-bounded, superseded by a new row and never edited
 *    (§13), so the row a result was interpreted against still says in ten
 *    years exactly what it said today. A copy would be a second place for
 *    the same fact to live.
 *
 * 3. **A result names its sample.** Reference-range selection needs the
 *    patient's age *on the day the specimen was taken*, so the result has
 *    to know which specimen that was. It cannot be re-derived from
 *    `tests.sample_type_id` — once a rejected sample has a replacement,
 *    that join is ambiguous — so the sample is resolved through
 *    `sample_items` when the result is first written and stored.
 *    `fk_results_sample_item` then makes the database refuse a result whose
 *    sample never carried its test.
 *
 * 4. **`result_versions` has no `updated_at`.** It is append-only, for the
 *    same reason `sample_events` is: there is no shape here for an edit to
 *    be written into, and nothing updates or deletes a row.
 */
export class Results1759161600000 implements MigrationInterface {
  name = "Results1759161600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // A result points at the range it was interpreted against, and every
    // tenant-owned child references its parent through `(id, tenant_id)`
    // (docs/DATABASE.md §40). `reference_ranges` was created before that
    // was needed of it, so the target the foreign key needs is added here.
    await queryRunner.query(`
      ALTER TABLE "reference_ranges"
        ADD CONSTRAINT "uq_reference_ranges_id_tenant" UNIQUE ("id", "tenant_id")
    `);

    // ---------------------------------------------------------------- results
    await queryRunner.query(`
      CREATE TABLE "results" (
        "id"                 uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"          uuid          NOT NULL,
        "branch_id"          uuid          NOT NULL,
        "order_item_id"      uuid          NOT NULL,
        "test_parameter_id"  uuid          NOT NULL,
        "sample_id"          uuid,
        "value_numeric"      numeric(14,4),
        "value_text"         text,
        "unit"               varchar(50),
        "flag"               varchar(20),
        "status"             varchar(20)   NOT NULL DEFAULT 'DRAFT',
        "reference_range_id" uuid,
        "previous_result_id" uuid,
        "delta_percent"      numeric,
        "entered_by"         uuid,
        "verified_by"        uuid,
        "created_at"         timestamptz   NOT NULL DEFAULT now(),
        "updated_at"         timestamptz   NOT NULL DEFAULT now(),
        "version"            integer       NOT NULL DEFAULT 1,
        CONSTRAINT "pk_results" PRIMARY KEY ("id"),
        CONSTRAINT "ck_results_status" CHECK ("status" IN (
          'DRAFT', 'SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED', 'RELEASED'
        )),
        CONSTRAINT "ck_results_flag" CHECK ("flag" IS NULL OR "flag" IN (
          'NORMAL', 'LOW', 'HIGH', 'CRITICAL_LOW', 'CRITICAL_HIGH'
        )),
        CONSTRAINT "ck_results_version_positive" CHECK ("version" >= 1),
        -- One value, in whichever column its data type belongs to.
        CONSTRAINT "ck_results_single_value" CHECK (
          "value_numeric" IS NULL OR "value_text" IS NULL
        ),
        -- A draft may be empty — that is what a draft is for. Anything past
        -- it has been stated, and a submitted result with no value would
        -- travel through verification and onto a report as a blank line.
        CONSTRAINT "ck_results_submitted_has_value" CHECK (
          "status" = 'DRAFT' OR "value_numeric" IS NOT NULL OR "value_text" IS NOT NULL
        ),
        -- A flag is an interpretation of a number. Text results are
        -- reported as written and have nothing to compare against.
        CONSTRAINT "ck_results_flag_needs_numeric" CHECK (
          "flag" IS NULL OR "value_numeric" IS NOT NULL
        ),
        CONSTRAINT "ck_results_previous_not_self" CHECK ("previous_result_id" <> "id"),
        CONSTRAINT "fk_results_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_results_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_results_order_item" FOREIGN KEY ("order_item_id", "tenant_id")
          REFERENCES "order_items" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_results_parameter" FOREIGN KEY ("test_parameter_id", "tenant_id")
          REFERENCES "test_parameters" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_results_sample" FOREIGN KEY ("sample_id", "tenant_id")
          REFERENCES "samples" ("id", "tenant_id") ON DELETE RESTRICT,
        -- The specimen this result came from must be one that actually
        -- carried this test. sample_items is the explicit sample-to-test
        -- link, and the database is where that agreement belongs: a result
        -- filed against the wrong tube is not a bug anybody notices by
        -- reading it. A null sample_id skips the check (MATCH SIMPLE),
        -- which is correct for a test needing no specimen.
        CONSTRAINT "fk_results_sample_item" FOREIGN KEY ("sample_id", "order_item_id")
          REFERENCES "sample_items" ("sample_id", "order_item_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_results_reference_range" FOREIGN KEY ("reference_range_id", "tenant_id")
          REFERENCES "reference_ranges" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_results_previous" FOREIGN KEY ("previous_result_id", "tenant_id")
          REFERENCES "results" ("id", "tenant_id") ON DELETE RESTRICT,
        -- Users are a global identity, so these keys are single-column by
        -- nature rather than by omission (docs/MULTI_TENANCY.md §13).
        CONSTRAINT "fk_results_entered_by" FOREIGN KEY ("entered_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_results_verified_by" FOREIGN KEY ("verified_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        -- Target for the composite keys result_versions, the self-reference
        -- above and critical_value_acknowledgements carry.
        CONSTRAINT "uq_results_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // One live result per parameter of an ordered test. A repeat is a new
    // version of this row, not a second row: two rows for one parameter is
    // how a report ends up printing a patient's haemoglobin twice with
    // different numbers.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_results_order_item_parameter"
        ON "results" ("order_item_id", "test_parameter_id")
    `);
    await queryRunner.query(`CREATE INDEX "ix_results_tenant" ON "results" ("tenant_id")`);
    await queryRunner.query(
      `CREATE INDEX "ix_results_order_item" ON "results" ("tenant_id", "order_item_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_results_sample" ON "results" ("tenant_id", "sample_id")`,
    );
    // The delta check: this patient's previous value for one parameter,
    // most recent first. Without it every submission scans the tenant's
    // whole result history.
    await queryRunner.query(`
      CREATE INDEX "ix_results_parameter_history"
        ON "results" ("tenant_id", "test_parameter_id", "created_at" DESC)
    `);
    // The verification worklist Phase 11.5 opens on.
    await queryRunner.query(`
      CREATE INDEX "ix_results_branch_status"
        ON "results" ("tenant_id", "branch_id", "status", "created_at" DESC)
    `);

    // -------------------------------------------------------- result_versions
    await queryRunner.query(`
      CREATE TABLE "result_versions" (
        "id"             uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"      uuid          NOT NULL,
        "result_id"      uuid          NOT NULL,
        "version_number" integer       NOT NULL,
        "value_numeric"  numeric(14,4),
        "value_text"     text,
        "unit"           varchar(50),
        "flag"           varchar(20),
        "status"         varchar(20)   NOT NULL,
        "reason"         text,
        "created_by"     uuid,
        "created_at"     timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_result_versions" PRIMARY KEY ("id"),
        CONSTRAINT "ck_result_versions_number_positive" CHECK ("version_number" >= 1),
        CONSTRAINT "ck_result_versions_single_value" CHECK (
          "value_numeric" IS NULL OR "value_text" IS NULL
        ),
        CONSTRAINT "ck_result_versions_flag" CHECK ("flag" IS NULL OR "flag" IN (
          'NORMAL', 'LOW', 'HIGH', 'CRITICAL_LOW', 'CRITICAL_HIGH'
        )),
        CONSTRAINT "ck_result_versions_status" CHECK ("status" IN (
          'DRAFT', 'SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED', 'RELEASED'
        )),
        CONSTRAINT "fk_result_versions_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        -- RESTRICT, not CASCADE: the history is the reason the table
        -- exists, so nothing may delete a result out from under it.
        CONSTRAINT "fk_result_versions_result" FOREIGN KEY ("result_id", "tenant_id")
          REFERENCES "results" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_result_versions_created_by" FOREIGN KEY ("created_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT
      )
    `);
    // Version numbers are dense per result, and the uniqueness is what
    // stops two concurrent submissions from both writing version 2.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_result_versions_result_number"
        ON "result_versions" ("result_id", "version_number")
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_result_versions_tenant" ON "result_versions" ("tenant_id")`,
    );

    // ------------------------------------ critical_value_acknowledgements
    await queryRunner.query(`
      CREATE TABLE "critical_value_acknowledgements" (
        "id"              uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"       uuid          NOT NULL,
        "result_id"       uuid          NOT NULL,
        "result_version"  integer       NOT NULL,
        "notified_person" varchar(200)  NOT NULL,
        "notified_at"     timestamptz   NOT NULL DEFAULT now(),
        "read_back"       text          NOT NULL,
        "notified_by"     uuid,
        "created_at"      timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_critical_value_acknowledgements" PRIMARY KEY ("id"),
        CONSTRAINT "ck_critical_acks_version_positive" CHECK ("result_version" >= 1),
        -- Both are the record of a telephone call, and a blank one is worse
        -- than none: it looks like the call was made.
        CONSTRAINT "ck_critical_acks_person" CHECK (length(btrim("notified_person")) > 0),
        CONSTRAINT "ck_critical_acks_read_back" CHECK (length(btrim("read_back")) > 0),
        CONSTRAINT "fk_critical_acks_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_critical_acks_result" FOREIGN KEY ("result_id", "tenant_id")
          REFERENCES "results" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_critical_acks_notified_by" FOREIGN KEY ("notified_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT
      )
    `);
    // "Is this result's *current* value acknowledged?" — the question
    // Phase 12.2 asks before it releases a report. The acknowledgement is
    // pinned to the version it was made for, so amending a critical result
    // asks for the call to be made again rather than inheriting the answer
    // given about a different number.
    await queryRunner.query(`
      CREATE INDEX "ix_critical_acks_result"
        ON "critical_value_acknowledgements" ("result_id", "result_version")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_critical_acks_tenant"
        ON "critical_value_acknowledgements" ("tenant_id")
    `);
  }

  /** Reverse order, so every dependant is gone before what it depends on. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ["critical_value_acknowledgements", "result_versions", "results"]) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
    }

    await queryRunner.query(`
      ALTER TABLE "reference_ranges" DROP CONSTRAINT IF EXISTS "uq_reference_ranges_id_tenant"
    `);
  }
}
