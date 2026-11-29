export class ReportLifecycle1759507200000 {
    name = "ReportLifecycle1759507200000";
    async up(queryRunner) {
        await queryRunner.query(`
      CREATE TABLE "reports" (
        "id"                 uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"          uuid          NOT NULL,
        "branch_id"          uuid          NOT NULL,
        "patient_id"         uuid          NOT NULL,
        "order_id"           uuid          NOT NULL,
        "report_number"      varchar(50)   NOT NULL,
        "status"             varchar(20)   NOT NULL DEFAULT 'GENERATED',
        "current_version_id" uuid,
        "released_at"        timestamptz,
        "created_at"         timestamptz   NOT NULL DEFAULT now(),
        "updated_at"         timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_reports" PRIMARY KEY ("id"),
        CONSTRAINT "ck_reports_status" CHECK ("status" IN (
          'GENERATED', 'RELEASED', 'AMENDED'
        )),
        -- One answer to "has this gone to the patient".
        CONSTRAINT "ck_reports_released_matches_status" CHECK (
          ("status" = 'RELEASED') = ("released_at" IS NOT NULL)
        ),
        CONSTRAINT "fk_reports_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_reports_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_reports_patient" FOREIGN KEY ("patient_id", "tenant_id")
          REFERENCES "patients" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_reports_order" FOREIGN KEY ("order_id", "tenant_id")
          REFERENCES "orders" ("id", "tenant_id") ON DELETE RESTRICT,
        -- Target for the composite key report_versions carries.
        CONSTRAINT "uq_reports_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
        await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_reports_order" ON "reports" ("order_id")
    `);
        await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_reports_tenant_number" ON "reports" ("tenant_id", "report_number")
    `);
        await queryRunner.query(`CREATE INDEX "ix_reports_tenant" ON "reports" ("tenant_id")`);
        await queryRunner.query(`
      CREATE INDEX "ix_reports_branch_status"
        ON "reports" ("tenant_id", "branch_id", "status", "created_at" DESC)
    `);
        await queryRunner.query(`
      CREATE INDEX "ix_reports_patient" ON "reports" ("tenant_id", "patient_id")
    `);
        await queryRunner.query(`
      CREATE TABLE "report_versions" (
        "id"             uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"      uuid          NOT NULL,
        "report_id"      uuid          NOT NULL,
        "version_number" integer       NOT NULL,
        "file_id"        uuid          NOT NULL,
        "generated_at"   timestamptz   NOT NULL DEFAULT now(),
        "released_at"    timestamptz,
        "created_by"     uuid,
        "release_reason" text,
        "created_at"     timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_report_versions" PRIMARY KEY ("id"),
        CONSTRAINT "ck_report_versions_number_positive" CHECK ("version_number" >= 1),
        -- Version 1 is the report; every version after it exists because
        -- something was wrong with the one before, and says what.
        CONSTRAINT "ck_report_versions_amendment_has_reason" CHECK (
          "version_number" = 1 OR length(btrim(COALESCE("release_reason", ''))) > 0
        ),
        CONSTRAINT "fk_report_versions_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        -- RESTRICT, not CASCADE: the versions are the report's history and
        -- nothing may delete the report out from under them.
        CONSTRAINT "fk_report_versions_report" FOREIGN KEY ("report_id", "tenant_id")
          REFERENCES "reports" ("id", "tenant_id") ON DELETE RESTRICT,
        -- The stored PDF. RESTRICT is what stops a released document's
        -- bytes being deleted while the version still points at them.
        CONSTRAINT "fk_report_versions_file" FOREIGN KEY ("file_id", "tenant_id")
          REFERENCES "files" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_report_versions_created_by" FOREIGN KEY ("created_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_report_versions_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
        await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_report_versions_report_number"
        ON "report_versions" ("report_id", "version_number")
    `);
        await queryRunner.query(`
      CREATE INDEX "ix_report_versions_tenant" ON "report_versions" ("tenant_id")
    `);
        await queryRunner.query(`
      ALTER TABLE "reports"
        ADD CONSTRAINT "fk_reports_current_version"
          FOREIGN KEY ("current_version_id", "tenant_id")
          REFERENCES "report_versions" ("id", "tenant_id") ON DELETE RESTRICT
    `);
        await queryRunner.query(`DROP VIEW IF EXISTS "order_item_results"`);
        await queryRunner.query(`
      CREATE VIEW "order_item_results" AS
        SELECT "tenant_id",
               "order_item_id",
               "id",
               "status",
               "verified_at",
               "verified_by",
               ("value_numeric" IS NOT NULL OR "value_text" IS NOT NULL) AS "has_value"
          FROM "results"
        UNION ALL
        SELECT "tenant_id",
               "order_item_id",
               "id",
               "status",
               "verified_at",
               "verified_by",
               ("culture_result" IS NOT NULL) AS "has_value"
          FROM "micro_results"
        UNION ALL
        SELECT "tenant_id",
               "order_item_id",
               "id",
               "status",
               "verified_at",
               "verified_by",
               (
                 length(btrim(COALESCE("gross_description", ''))) > 0
                 OR length(btrim(COALESCE("microscopy", ''))) > 0
                 OR length(btrim(COALESCE("impression", ''))) > 0
                 OR length(btrim(COALESCE("note", ''))) > 0
               ) AS "has_value"
          FROM "narrative_results"
    `);
    }
    async down(queryRunner) {
        await queryRunner.query(`DROP VIEW IF EXISTS "order_item_results"`);
        await queryRunner.query(`
      CREATE VIEW "order_item_results" AS
        SELECT "tenant_id", "order_item_id", "id", "status", "verified_at",
               ("value_numeric" IS NOT NULL OR "value_text" IS NOT NULL) AS "has_value"
          FROM "results"
        UNION ALL
        SELECT "tenant_id", "order_item_id", "id", "status", "verified_at",
               ("culture_result" IS NOT NULL) AS "has_value"
          FROM "micro_results"
        UNION ALL
        SELECT "tenant_id", "order_item_id", "id", "status", "verified_at",
               (
                 length(btrim(COALESCE("gross_description", ''))) > 0
                 OR length(btrim(COALESCE("microscopy", ''))) > 0
                 OR length(btrim(COALESCE("impression", ''))) > 0
                 OR length(btrim(COALESCE("note", ''))) > 0
               ) AS "has_value"
          FROM "narrative_results"
    `);
        await queryRunner.query(`
      ALTER TABLE "reports" DROP CONSTRAINT IF EXISTS "fk_reports_current_version"
    `);
        await queryRunner.query(`DROP TABLE IF EXISTS "report_versions"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "reports"`);
    }
}
//# sourceMappingURL=1759507200000-ReportLifecycle.js.map