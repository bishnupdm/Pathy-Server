export class PatientsAndVisits1758643200000 {
    name = "PatientsAndVisits1758643200000";
    async up(queryRunner) {
        await queryRunner.query(`
      CREATE TABLE "patients" (
        "id"            uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"     uuid         NOT NULL,
        "patient_code"  varchar(50)  NOT NULL,
        "first_name"    varchar(100) NOT NULL,
        "last_name"     varchar(100),
        "date_of_birth" date,
        "gender"        varchar(10)  NOT NULL,
        "phone"         varchar(30),
        "email"         varchar(255),
        "address"       text,
        "blood_group"   varchar(5),
        "created_at"    timestamptz  NOT NULL DEFAULT now(),
        "updated_at"    timestamptz  NOT NULL DEFAULT now(),
        "version"       integer      NOT NULL DEFAULT 1,
        "deleted_at"    timestamptz,
        CONSTRAINT "pk_patients" PRIMARY KEY ("id"),
        CONSTRAINT "ck_patients_gender" CHECK ("gender" IN ('MALE', 'FEMALE', 'OTHER')),
        CONSTRAINT "ck_patients_blood_group" CHECK (
          "blood_group" IS NULL
          OR "blood_group" IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')
        ),
        -- A birth date in the future is a typo, every time.
        CONSTRAINT "ck_patients_date_of_birth" CHECK (
          "date_of_birth" IS NULL OR "date_of_birth" <= CURRENT_DATE
        ),
        CONSTRAINT "ck_patients_version_positive" CHECK ("version" >= 1),
        CONSTRAINT "fk_patients_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        -- Target for the composite foreign keys from visits, and from the
        -- orders, samples and results of later phases.
        CONSTRAINT "uq_patients_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
        await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_patients_tenant_code" ON "patients" ("tenant_id", "patient_code")
    `);
        await queryRunner.query(`CREATE INDEX "ix_patients_tenant" ON "patients" ("tenant_id")`);
        await queryRunner.query(`CREATE INDEX "ix_patients_phone" ON "patients" ("tenant_id", "phone")`);
        await queryRunner.query(`
      CREATE INDEX "ix_patients_name_dob"
        ON "patients" ("tenant_id", lower("first_name"), "date_of_birth")
    `);
        await queryRunner.query(`
      CREATE TABLE "visits" (
        "id"           uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"    uuid        NOT NULL,
        "branch_id"    uuid        NOT NULL,
        "patient_id"   uuid        NOT NULL,
        "doctor_id"    uuid,
        "visit_number" varchar(50) NOT NULL,
        "visit_date"   timestamptz NOT NULL DEFAULT now(),
        "status"       varchar(20) NOT NULL DEFAULT 'OPEN',
        "notes"        text,
        "created_by"   uuid,
        "created_at"   timestamptz NOT NULL DEFAULT now(),
        "updated_at"   timestamptz NOT NULL DEFAULT now(),
        "version"      integer     NOT NULL DEFAULT 1,
        CONSTRAINT "pk_visits" PRIMARY KEY ("id"),
        CONSTRAINT "ck_visits_status" CHECK ("status" IN ('OPEN', 'COMPLETED', 'CANCELLED')),
        CONSTRAINT "ck_visits_version_positive" CHECK ("version" >= 1),
        CONSTRAINT "fk_visits_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_visits_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_visits_patient" FOREIGN KEY ("patient_id", "tenant_id")
          REFERENCES "patients" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_visits_doctor" FOREIGN KEY ("doctor_id", "tenant_id")
          REFERENCES "doctors" ("id", "tenant_id") ON DELETE RESTRICT,
        -- The user is a global identity, so this key is single-column by
        -- nature rather than by omission (docs/MULTI_TENANCY.md §13).
        CONSTRAINT "fk_visits_created_by" FOREIGN KEY ("created_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        -- Target for the composite foreign keys orders will carry.
        CONSTRAINT "uq_visits_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
        await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_visits_tenant_branch_number"
        ON "visits" ("tenant_id", "branch_id", "visit_number")
    `);
        await queryRunner.query(`CREATE INDEX "ix_visits_tenant" ON "visits" ("tenant_id")`);
        await queryRunner.query(`CREATE INDEX "ix_visits_patient" ON "visits" ("tenant_id", "patient_id")`);
        await queryRunner.query(`
      CREATE INDEX "ix_visits_branch_date"
        ON "visits" ("tenant_id", "branch_id", "visit_date" DESC)
    `);
        await queryRunner.query(`
      CREATE TABLE "number_counters" (
        "tenant_id"  uuid        NOT NULL,
        "scope"      varchar(30) NOT NULL,
        "scope_key"  varchar(64) NOT NULL,
        "period"     varchar(8)  NOT NULL,
        "last_value" bigint      NOT NULL DEFAULT 0,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_number_counters"
          PRIMARY KEY ("tenant_id", "scope", "scope_key", "period"),
        CONSTRAINT "ck_number_counters_last_value" CHECK ("last_value" >= 0),
        -- A counter has no meaning without its tenant and holds no history
        -- worth protecting, so it follows the tenant out rather than
        -- blocking its removal.
        CONSTRAINT "fk_number_counters_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE CASCADE
      )
    `);
    }
    async down(queryRunner) {
        for (const table of ["number_counters", "visits", "patients"]) {
            await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
        }
    }
}
//# sourceMappingURL=1758643200000-PatientsAndVisits.js.map