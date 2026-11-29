export class ResultConfiguration1759075200000 {
    name = "ResultConfiguration1759075200000";
    async up(queryRunner) {
        await queryRunner.query(`
      ALTER TABLE "tests"
        ADD COLUMN "result_type" varchar(20) NOT NULL DEFAULT 'QUANTITATIVE',
        ADD COLUMN "method"      varchar(200)
    `);
        await queryRunner.query(`
      ALTER TABLE "tests"
        ADD CONSTRAINT "ck_tests_result_type"
        CHECK ("result_type" IN ('QUANTITATIVE', 'MICROBIOLOGY', 'NARRATIVE'))
    `);
        await queryRunner.query(`
      ALTER TABLE "test_parameters"
        ADD COLUMN "is_calculated" boolean NOT NULL DEFAULT false,
        ADD COLUMN "formula"       text
    `);
        await queryRunner.query(`
      ALTER TABLE "test_parameters"
        ADD CONSTRAINT "ck_test_parameters_formula" CHECK (
          ("is_calculated" = false AND "formula" IS NULL)
          OR ("is_calculated" = true
              AND "formula" IS NOT NULL
              AND length(btrim("formula")) > 0)
        )
    `);
        await queryRunner.query(`
      ALTER TABLE "test_parameters"
        ADD CONSTRAINT "ck_test_parameters_calculated_is_numeric"
        CHECK ("is_calculated" = false OR "data_type" = 'NUMERIC')
    `);
        await queryRunner.query(`
      CREATE TABLE "organisms" (
        "id"          uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"   uuid         NOT NULL,
        "name"        varchar(200) NOT NULL,
        "code"        varchar(50)  NOT NULL,
        "gram_stain"  varchar(20)  NOT NULL DEFAULT 'NOT_APPLICABLE',
        "description" text,
        "status"      varchar(20)  NOT NULL DEFAULT 'ACTIVE',
        "created_at"  timestamptz  NOT NULL DEFAULT now(),
        "updated_at"  timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_organisms" PRIMARY KEY ("id"),
        CONSTRAINT "ck_organisms_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "ck_organisms_gram_stain"
          CHECK ("gram_stain" IN ('POSITIVE', 'NEGATIVE', 'VARIABLE', 'NOT_APPLICABLE')),
        CONSTRAINT "fk_organisms_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_organisms_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_organisms_tenant_code" ON "organisms" ("tenant_id", "code")`);
        await queryRunner.query(`CREATE INDEX "ix_organisms_tenant" ON "organisms" ("tenant_id")`);
        await queryRunner.query(`
      CREATE TABLE "antibiotics" (
        "id"               uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"        uuid         NOT NULL,
        "name"             varchar(200) NOT NULL,
        "code"             varchar(50)  NOT NULL,
        "antibiotic_class" varchar(100),
        "description"      text,
        "display_order"    integer      NOT NULL DEFAULT 0,
        "status"           varchar(20)  NOT NULL DEFAULT 'ACTIVE',
        "created_at"       timestamptz  NOT NULL DEFAULT now(),
        "updated_at"       timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_antibiotics" PRIMARY KEY ("id"),
        CONSTRAINT "ck_antibiotics_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "fk_antibiotics_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_antibiotics_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_antibiotics_tenant_code" ON "antibiotics" ("tenant_id", "code")`);
        await queryRunner.query(`CREATE INDEX "ix_antibiotics_tenant" ON "antibiotics" ("tenant_id")`);
        await queryRunner.query(`
      CREATE TABLE "test_templates" (
        "id"            uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"     uuid         NOT NULL,
        "test_id"       uuid         NOT NULL,
        "kind"          varchar(20)  NOT NULL DEFAULT 'INTERPRETATION',
        "title"         varchar(200) NOT NULL,
        "body"          text         NOT NULL,
        "display_order" integer      NOT NULL DEFAULT 0,
        "created_at"    timestamptz  NOT NULL DEFAULT now(),
        "updated_at"    timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_test_templates" PRIMARY KEY ("id"),
        CONSTRAINT "ck_test_templates_kind" CHECK ("kind" IN ('INTERPRETATION', 'COMMENT')),
        CONSTRAINT "ck_test_templates_body" CHECK (length(btrim("body")) > 0),
        CONSTRAINT "fk_test_templates_test" FOREIGN KEY ("test_id", "tenant_id")
          REFERENCES "tests" ("id", "tenant_id") ON DELETE CASCADE
      )
    `);
        await queryRunner.query(`
      CREATE INDEX "ix_test_templates_test"
        ON "test_templates" ("tenant_id", "test_id", "kind", "display_order")
    `);
        await queryRunner.query(`CREATE INDEX "ix_test_templates_tenant" ON "test_templates" ("tenant_id")`);
        await queryRunner.query(`
      CREATE TABLE "narrative_templates" (
        "id"                uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"         uuid         NOT NULL,
        "sample_type_id"    uuid,
        "name"              varchar(200) NOT NULL,
        "code"              varchar(50)  NOT NULL,
        "gross_description" text,
        "microscopy"        text,
        "impression"        text,
        "note"              text,
        "description"       text,
        "status"            varchar(20)  NOT NULL DEFAULT 'ACTIVE',
        "created_at"        timestamptz  NOT NULL DEFAULT now(),
        "updated_at"        timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_narrative_templates" PRIMARY KEY ("id"),
        CONSTRAINT "ck_narrative_templates_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "fk_narrative_templates_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_narrative_templates_sample_type"
          FOREIGN KEY ("sample_type_id", "tenant_id")
          REFERENCES "sample_types" ("id", "tenant_id") ON DELETE RESTRICT
      )
    `);
        await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_narrative_templates_tenant_code"
        ON "narrative_templates" ("tenant_id", "code")
    `);
        await queryRunner.query(`CREATE INDEX "ix_narrative_templates_tenant" ON "narrative_templates" ("tenant_id")`);
        await queryRunner.query(`
      CREATE INDEX "ix_narrative_templates_sample_type"
        ON "narrative_templates" ("tenant_id", "sample_type_id")
    `);
    }
    async down(queryRunner) {
        await queryRunner.query(`DROP TABLE IF EXISTS "narrative_templates"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "test_templates"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "antibiotics"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "organisms"`);
        await queryRunner.query(`
      ALTER TABLE "test_parameters"
        DROP CONSTRAINT IF EXISTS "ck_test_parameters_calculated_is_numeric"
    `);
        await queryRunner.query(`
      ALTER TABLE "test_parameters" DROP CONSTRAINT IF EXISTS "ck_test_parameters_formula"
    `);
        await queryRunner.query(`
      ALTER TABLE "test_parameters"
        DROP COLUMN IF EXISTS "formula",
        DROP COLUMN IF EXISTS "is_calculated"
    `);
        await queryRunner.query(`ALTER TABLE "tests" DROP CONSTRAINT IF EXISTS "ck_tests_result_type"`);
        await queryRunner.query(`
      ALTER TABLE "tests"
        DROP COLUMN IF EXISTS "method",
        DROP COLUMN IF EXISTS "result_type"
    `);
    }
}
//# sourceMappingURL=1759075200000-ResultConfiguration.js.map