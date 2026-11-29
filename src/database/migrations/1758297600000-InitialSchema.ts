import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Foundational schema — tenancy, identity, RBAC and laboratory master data
 * (docs/PHASES.md §8, docs/DATABASE.md §5–§16).
 *
 * Written by hand rather than generated. Two things in it cannot be expressed
 * through entity decorators, and both are required by the documents:
 *
 * 1. **Composite foreign keys.** docs/DATABASE.md §40 requires the *database*
 *    to prevent cross-tenant references. Every tenant-owned parent therefore
 *    carries `UNIQUE (id, tenant_id)`, and every child referencing one keys
 *    on `(parent_id, tenant_id)`. A row pointing at another tenant's record
 *    is then rejected by PostgreSQL, not merely by application code that
 *    might forget to check.
 *
 * 2. **CHECK constraints** for status sets and value sanity, kept out of
 *    native enum types so the sets stay revisable (see database/entities/status.ts).
 *
 * `migration:generate` does not know about either, so its output must be
 * reviewed rather than applied blindly (docs/DATABASE.md §45).
 */
export class InitialSchema1758297600000 implements MigrationInterface {
  name = "InitialSchema1758297600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ---------------------------------------------------------------- tenants
    // The isolation root. The only table without a tenant_id of its own.
    await queryRunner.query(`
      CREATE TABLE "tenants" (
        "id"         uuid         NOT NULL DEFAULT gen_random_uuid(),
        "name"       varchar(200) NOT NULL,
        "code"       varchar(50)  NOT NULL,
        "status"     varchar(20)  NOT NULL DEFAULT 'ACTIVE',
        "created_at" timestamptz  NOT NULL DEFAULT now(),
        "updated_at" timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_tenants" PRIMARY KEY ("id"),
        CONSTRAINT "ck_tenants_status" CHECK ("status" IN ('ACTIVE', 'SUSPENDED', 'INACTIVE'))
      )
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX "uq_tenants_code" ON "tenants" ("code")`);

    // ------------------------------------------------------------------ users
    // Global identities: one person may serve several laboratories, so a user
    // is never owned by a tenant (docs/MULTI_TENANCY.md §13).
    await queryRunner.query(`
      CREATE TABLE "users" (
        "id"            uuid         NOT NULL DEFAULT gen_random_uuid(),
        "email"         varchar(255) NOT NULL,
        "phone"         varchar(30),
        "password_hash" varchar(255) NOT NULL,
        "name"          varchar(200) NOT NULL,
        "status"        varchar(20)  NOT NULL DEFAULT 'ACTIVE',
        "created_at"    timestamptz  NOT NULL DEFAULT now(),
        "updated_at"    timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_users" PRIMARY KEY ("id"),
        CONSTRAINT "ck_users_status" CHECK ("status" IN ('ACTIVE', 'SUSPENDED', 'INACTIVE'))
      )
    `);
    // Case-insensitive: an address differing only in case is the same account.
    await queryRunner.query(`CREATE UNIQUE INDEX "uq_users_email" ON "users" (lower("email"))`);

    // ------------------------------------------------------------ permissions
    // Platform-wide capability definitions, not tenant-owned.
    await queryRunner.query(`
      CREATE TABLE "permissions" (
        "id"          uuid         NOT NULL DEFAULT gen_random_uuid(),
        "code"        varchar(100) NOT NULL,
        "description" text,
        "created_at"  timestamptz  NOT NULL DEFAULT now(),
        "updated_at"  timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_permissions" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX "uq_permissions_code" ON "permissions" ("code")`);

    // --------------------------------------------------------------- branches
    await queryRunner.query(`
      CREATE TABLE "branches" (
        "id"         uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"  uuid         NOT NULL,
        "name"       varchar(200) NOT NULL,
        "code"       varchar(50)  NOT NULL,
        "address"    text,
        "phone"      varchar(30),
        "email"      varchar(255),
        "status"     varchar(20)  NOT NULL DEFAULT 'ACTIVE',
        "created_at" timestamptz  NOT NULL DEFAULT now(),
        "updated_at" timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_branches" PRIMARY KEY ("id"),
        CONSTRAINT "ck_branches_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "fk_branches_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        -- Target for composite foreign keys from branch-scoped children.
        CONSTRAINT "uq_branches_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_branches_tenant_code" ON "branches" ("tenant_id", "code")`,
    );
    await queryRunner.query(`CREATE INDEX "ix_branches_tenant" ON "branches" ("tenant_id")`);

    // ------------------------------------------------------ tenant_memberships
    await queryRunner.query(`
      CREATE TABLE "tenant_memberships" (
        "id"         uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"  uuid        NOT NULL,
        "user_id"    uuid        NOT NULL,
        "status"     varchar(20) NOT NULL DEFAULT 'ACTIVE',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_tenant_memberships" PRIMARY KEY ("id"),
        CONSTRAINT "ck_tenant_memberships_status"
          CHECK ("status" IN ('ACTIVE', 'SUSPENDED', 'INACTIVE')),
        CONSTRAINT "fk_tenant_memberships_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_tenant_memberships_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_tenant_memberships_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_tenant_memberships_tenant_user"
        ON "tenant_memberships" ("tenant_id", "user_id")
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_tenant_memberships_user" ON "tenant_memberships" ("user_id")`,
    );

    // ------------------------------------------------------------------ roles
    await queryRunner.query(`
      CREATE TABLE "roles" (
        "id"          uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"   uuid         NOT NULL,
        "name"        varchar(100) NOT NULL,
        "description" text,
        "created_at"  timestamptz  NOT NULL DEFAULT now(),
        "updated_at"  timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_roles" PRIMARY KEY ("id"),
        CONSTRAINT "fk_roles_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_roles_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_roles_tenant_name" ON "roles" ("tenant_id", "name")`,
    );
    await queryRunner.query(`CREATE INDEX "ix_roles_tenant" ON "roles" ("tenant_id")`);

    // -------------------------------------------------------- role_permissions
    // Role is tenant-owned, permission is global: no tenant boundary to cross.
    // Deletes cascade — dropping a role drops its grants rather than stranding
    // them.
    await queryRunner.query(`
      CREATE TABLE "role_permissions" (
        "id"            uuid        NOT NULL DEFAULT gen_random_uuid(),
        "role_id"       uuid        NOT NULL,
        "permission_id" uuid        NOT NULL,
        "created_at"    timestamptz NOT NULL DEFAULT now(),
        "updated_at"    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_role_permissions" PRIMARY KEY ("id"),
        CONSTRAINT "fk_role_permissions_role" FOREIGN KEY ("role_id")
          REFERENCES "roles" ("id") ON DELETE CASCADE,
        CONSTRAINT "fk_role_permissions_permission" FOREIGN KEY ("permission_id")
          REFERENCES "permissions" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_role_permissions_role_permission"
        ON "role_permissions" ("role_id", "permission_id")
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_role_permissions_permission" ON "role_permissions" ("permission_id")`,
    );

    // -------------------------------------------------------- membership_roles
    // Both sides tenant-owned: composite keys make a cross-tenant grant
    // impossible (docs/DATABASE.md §40).
    await queryRunner.query(`
      CREATE TABLE "membership_roles" (
        "id"            uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"     uuid        NOT NULL,
        "membership_id" uuid        NOT NULL,
        "role_id"       uuid        NOT NULL,
        "created_at"    timestamptz NOT NULL DEFAULT now(),
        "updated_at"    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_membership_roles" PRIMARY KEY ("id"),
        CONSTRAINT "fk_membership_roles_membership"
          FOREIGN KEY ("membership_id", "tenant_id")
          REFERENCES "tenant_memberships" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_membership_roles_role"
          FOREIGN KEY ("role_id", "tenant_id")
          REFERENCES "roles" ("id", "tenant_id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_membership_roles_membership_role"
        ON "membership_roles" ("membership_id", "role_id")
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_membership_roles_role" ON "membership_roles" ("role_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_membership_roles_tenant" ON "membership_roles" ("tenant_id")`,
    );

    // ------------------------------------------------------ branch_memberships
    await queryRunner.query(`
      CREATE TABLE "branch_memberships" (
        "id"            uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"     uuid        NOT NULL,
        "membership_id" uuid        NOT NULL,
        "branch_id"     uuid        NOT NULL,
        "created_at"    timestamptz NOT NULL DEFAULT now(),
        "updated_at"    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_branch_memberships" PRIMARY KEY ("id"),
        CONSTRAINT "fk_branch_memberships_membership"
          FOREIGN KEY ("membership_id", "tenant_id")
          REFERENCES "tenant_memberships" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_branch_memberships_branch"
          FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_branch_memberships_membership_branch"
        ON "branch_memberships" ("membership_id", "branch_id")
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_branch_memberships_branch" ON "branch_memberships" ("branch_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_branch_memberships_tenant" ON "branch_memberships" ("tenant_id")`,
    );

    await this.createMasterData(queryRunner);
  }

  /** Tenant-owned laboratory configuration (docs/DATABASE.md §7–§16). */
  private async createMasterData(queryRunner: QueryRunner): Promise<void> {
    // departments / sample_types / containers share one shape.
    for (const table of ["departments", "sample_types", "containers"]) {
      const description = table === "departments" ? "" : `"description" text,`;
      await queryRunner.query(`
        CREATE TABLE "${table}" (
          "id"         uuid         NOT NULL DEFAULT gen_random_uuid(),
          "tenant_id"  uuid         NOT NULL,
          "name"       varchar(200) NOT NULL,
          "code"       varchar(50)  NOT NULL,
          ${description}
          "status"     varchar(20)  NOT NULL DEFAULT 'ACTIVE',
          "created_at" timestamptz  NOT NULL DEFAULT now(),
          "updated_at" timestamptz  NOT NULL DEFAULT now(),
          CONSTRAINT "pk_${table}" PRIMARY KEY ("id"),
          CONSTRAINT "ck_${table}_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
          CONSTRAINT "fk_${table}_tenant" FOREIGN KEY ("tenant_id")
            REFERENCES "tenants" ("id") ON DELETE RESTRICT,
          CONSTRAINT "uq_${table}_id_tenant" UNIQUE ("id", "tenant_id")
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "uq_${table}_tenant_code" ON "${table}" ("tenant_id", "code")`,
      );
      await queryRunner.query(`CREATE INDEX "ix_${table}_tenant" ON "${table}" ("tenant_id")`);
    }

    // ------------------------------------------------------------------ tests
    // department/sample_type/container are ON DELETE RESTRICT: retiring
    // configuration must not silently detach the tests that depend on it.
    await queryRunner.query(`
      CREATE TABLE "tests" (
        "id"               uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"        uuid          NOT NULL,
        "department_id"    uuid,
        "name"             varchar(200)  NOT NULL,
        "code"             varchar(50)   NOT NULL,
        "description"      text,
        "sample_type_id"   uuid,
        "container_id"     uuid,
        "price"            numeric(12,2) NOT NULL DEFAULT 0,
        "turnaround_time"  integer,
        "status"           varchar(20)   NOT NULL DEFAULT 'ACTIVE',
        "version"          integer       NOT NULL DEFAULT 1,
        "created_at"       timestamptz   NOT NULL DEFAULT now(),
        "updated_at"       timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_tests" PRIMARY KEY ("id"),
        CONSTRAINT "ck_tests_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "ck_tests_price_non_negative" CHECK ("price" >= 0),
        CONSTRAINT "ck_tests_turnaround_positive"
          CHECK ("turnaround_time" IS NULL OR "turnaround_time" > 0),
        CONSTRAINT "ck_tests_version_positive" CHECK ("version" > 0),
        CONSTRAINT "fk_tests_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_tests_department" FOREIGN KEY ("department_id", "tenant_id")
          REFERENCES "departments" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_tests_sample_type" FOREIGN KEY ("sample_type_id", "tenant_id")
          REFERENCES "sample_types" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_tests_container" FOREIGN KEY ("container_id", "tenant_id")
          REFERENCES "containers" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "uq_tests_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_tests_tenant_code" ON "tests" ("tenant_id", "code")`,
    );
    await queryRunner.query(`CREATE INDEX "ix_tests_tenant" ON "tests" ("tenant_id")`);
    await queryRunner.query(`CREATE INDEX "ix_tests_department" ON "tests" ("department_id")`);
    await queryRunner.query(`CREATE INDEX "ix_tests_sample_type" ON "tests" ("sample_type_id")`);
    await queryRunner.query(`CREATE INDEX "ix_tests_container" ON "tests" ("container_id")`);

    // -------------------------------------------------------- test_parameters
    await queryRunner.query(`
      CREATE TABLE "test_parameters" (
        "id"            uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"     uuid         NOT NULL,
        "test_id"       uuid         NOT NULL,
        "name"          varchar(200) NOT NULL,
        "code"          varchar(50)  NOT NULL,
        "data_type"     varchar(20)  NOT NULL DEFAULT 'NUMERIC',
        "unit"          varchar(50),
        "display_order" integer      NOT NULL DEFAULT 0,
        "created_at"    timestamptz  NOT NULL DEFAULT now(),
        "updated_at"    timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_test_parameters" PRIMARY KEY ("id"),
        CONSTRAINT "ck_test_parameters_data_type"
          CHECK ("data_type" IN ('NUMERIC', 'TEXT', 'OPTION', 'BOOLEAN')),
        CONSTRAINT "fk_test_parameters_test" FOREIGN KEY ("test_id", "tenant_id")
          REFERENCES "tests" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "uq_test_parameters_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_test_parameters_test_code"
        ON "test_parameters" ("test_id", "code")
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_test_parameters_test" ON "test_parameters" ("test_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_test_parameters_tenant" ON "test_parameters" ("tenant_id")`,
    );

    // ------------------------------------------------- test_parameter_options
    await queryRunner.query(`
      CREATE TABLE "test_parameter_options" (
        "id"                uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"         uuid         NOT NULL,
        "test_parameter_id" uuid         NOT NULL,
        "value"             varchar(100) NOT NULL,
        "label"             varchar(200),
        "display_order"     integer      NOT NULL DEFAULT 0,
        "created_at"        timestamptz  NOT NULL DEFAULT now(),
        "updated_at"        timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_test_parameter_options" PRIMARY KEY ("id"),
        CONSTRAINT "fk_test_parameter_options_parameter"
          FOREIGN KEY ("test_parameter_id", "tenant_id")
          REFERENCES "test_parameters" ("id", "tenant_id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_test_parameter_options_parameter_value"
        ON "test_parameter_options" ("test_parameter_id", "value")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_test_parameter_options_parameter"
        ON "test_parameter_options" ("test_parameter_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_test_parameter_options_tenant"
        ON "test_parameter_options" ("tenant_id")
    `);

    // -------------------------------------------------------- reference_ranges
    // Versioned and time-bounded: a superseded range is closed with
    // effective_to, never edited, so historical results keep their original
    // interpretation (docs/DATABASE.md §13, §43).
    await queryRunner.query(`
      CREATE TABLE "reference_ranges" (
        "id"                uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"         uuid          NOT NULL,
        "test_parameter_id" uuid          NOT NULL,
        "gender"            varchar(10)   NOT NULL DEFAULT 'ANY',
        "age_min"           integer,
        "age_max"           integer,
        "age_unit"          varchar(10)   NOT NULL DEFAULT 'YEAR',
        "low_value"         numeric(14,4),
        "high_value"        numeric(14,4),
        "critical_low"      numeric(14,4),
        "critical_high"     numeric(14,4),
        "effective_from"    timestamptz   NOT NULL DEFAULT now(),
        "effective_to"      timestamptz,
        "version"           integer       NOT NULL DEFAULT 1,
        "created_at"        timestamptz   NOT NULL DEFAULT now(),
        "updated_at"        timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_reference_ranges" PRIMARY KEY ("id"),
        CONSTRAINT "ck_reference_ranges_gender"
          CHECK ("gender" IN ('MALE', 'FEMALE', 'OTHER', 'ANY')),
        CONSTRAINT "ck_reference_ranges_age_unit"
          CHECK ("age_unit" IN ('DAY', 'MONTH', 'YEAR')),
        CONSTRAINT "ck_reference_ranges_age_order"
          CHECK ("age_min" IS NULL OR "age_max" IS NULL OR "age_min" <= "age_max"),
        CONSTRAINT "ck_reference_ranges_value_order"
          CHECK ("low_value" IS NULL OR "high_value" IS NULL OR "low_value" <= "high_value"),
        CONSTRAINT "ck_reference_ranges_effective_order"
          CHECK ("effective_to" IS NULL OR "effective_from" < "effective_to"),
        CONSTRAINT "ck_reference_ranges_version_positive" CHECK ("version" > 0),
        CONSTRAINT "fk_reference_ranges_parameter"
          FOREIGN KEY ("test_parameter_id", "tenant_id")
          REFERENCES "test_parameters" ("id", "tenant_id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_reference_ranges_parameter" ON "reference_ranges" ("test_parameter_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "ix_reference_ranges_tenant" ON "reference_ranges" ("tenant_id")`,
    );
    await queryRunner.query(`
      CREATE INDEX "ix_reference_ranges_effective"
        ON "reference_ranges" ("test_parameter_id", "effective_from", "effective_to")
    `);

    // ---------------------------------------------------------------- doctors
    await queryRunner.query(`
      CREATE TABLE "doctors" (
        "id"                  uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"           uuid         NOT NULL,
        "name"                varchar(200) NOT NULL,
        "registration_number" varchar(100),
        "specialization"      varchar(150),
        "phone"               varchar(30),
        "email"               varchar(255),
        "status"              varchar(20)  NOT NULL DEFAULT 'ACTIVE',
        "created_at"          timestamptz  NOT NULL DEFAULT now(),
        "updated_at"          timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_doctors" PRIMARY KEY ("id"),
        CONSTRAINT "ck_doctors_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "fk_doctors_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_doctors_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // Partial: a registration number must be unique within the tenant, but
    // referrers may be recorded before their number is known.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_doctors_tenant_registration"
        ON "doctors" ("tenant_id", "registration_number")
        WHERE "registration_number" IS NOT NULL
    `);
    await queryRunner.query(`CREATE INDEX "ix_doctors_tenant" ON "doctors" ("tenant_id")`);
    await queryRunner.query(`CREATE INDEX "ix_doctors_name" ON "doctors" ("tenant_id", "name")`);

    // --------------------------------------------------------------- packages
    await queryRunner.query(`
      CREATE TABLE "packages" (
        "id"          uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"   uuid          NOT NULL,
        "name"        varchar(200)  NOT NULL,
        "code"        varchar(50)   NOT NULL,
        "description" text,
        "price"       numeric(12,2) NOT NULL DEFAULT 0,
        "status"      varchar(20)   NOT NULL DEFAULT 'ACTIVE',
        "created_at"  timestamptz   NOT NULL DEFAULT now(),
        "updated_at"  timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_packages" PRIMARY KEY ("id"),
        CONSTRAINT "ck_packages_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "ck_packages_price_non_negative" CHECK ("price" >= 0),
        CONSTRAINT "fk_packages_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_packages_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_packages_tenant_code" ON "packages" ("tenant_id", "code")`,
    );
    await queryRunner.query(`CREATE INDEX "ix_packages_tenant" ON "packages" ("tenant_id")`);

    // ----------------------------------------------------------- package_tests
    await queryRunner.query(`
      CREATE TABLE "package_tests" (
        "id"         uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"  uuid        NOT NULL,
        "package_id" uuid        NOT NULL,
        "test_id"    uuid        NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_package_tests" PRIMARY KEY ("id"),
        CONSTRAINT "fk_package_tests_package" FOREIGN KEY ("package_id", "tenant_id")
          REFERENCES "packages" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_package_tests_test" FOREIGN KEY ("test_id", "tenant_id")
          REFERENCES "tests" ("id", "tenant_id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_package_tests_package_test"
        ON "package_tests" ("package_id", "test_id")
    `);
    await queryRunner.query(`CREATE INDEX "ix_package_tests_test" ON "package_tests" ("test_id")`);
    await queryRunner.query(
      `CREATE INDEX "ix_package_tests_tenant" ON "package_tests" ("tenant_id")`,
    );
  }

  /**
   * Reverse order, so every dependant is gone before what it depends on.
   * Indexes and constraints fall with their tables.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [
      "package_tests",
      "packages",
      "doctors",
      "reference_ranges",
      "test_parameter_options",
      "test_parameters",
      "tests",
      "containers",
      "sample_types",
      "departments",
      "branch_memberships",
      "membership_roles",
      "role_permissions",
      "roles",
      "tenant_memberships",
      "branches",
      "permissions",
      "users",
      "tenants",
    ]) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
    }
  }
}
