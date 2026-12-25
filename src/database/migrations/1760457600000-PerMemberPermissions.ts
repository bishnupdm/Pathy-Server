import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Access is configured per member, and the seeded job roles are gone.
 *
 * Asked for directly, 2026-12-25: *remove those roles, because a member is
 * no longer assigned one — everybody's permissions are configured
 * individually and only the account owner remains, so member creation has no
 * role option at all.* It is the step
 * `docs/UI_IMPLEMENTATION_PLAN.md` §AG said the next cycle would take, and
 * the one the hidden `/settings/roles` entry was waiting for.
 *
 * Four decisions worth reading.
 *
 * 1. **Grants move before roles go.** Every non-owner membership's current
 *    role-derived permissions are copied into `membership_permissions`
 *    first, so nobody's access changes at the moment this runs. A migration
 *    that dropped the roles and left the grants to be re-entered by hand
 *    would lock a working laboratory out of its own screens.
 *
 * 2. **The owner is skipped deliberately.** Their authority is
 *    `tenant_memberships.is_owner` and the whole catalogue is resolved from
 *    that column (`PermissionService.ownerPermissions`), so copying rows for
 *    them would create a second, weaker answer to what the owner may do —
 *    and one an administrator could then edit away.
 *
 * 3. **Only the seven seeded job roles are deleted**, by the names
 *    `DEFAULT_ROLES` shipped, and `Account owner` is kept: it is the label
 *    the members list reads for the one membership that cannot be
 *    configured. A role a laboratory created itself is left alone — this
 *    migration removes what this system seeded, not what somebody wrote.
 *
 * 4. **The role model itself stays.** `roles`, `role_permissions`,
 *    `membership_roles` and the `role:*` codes are untouched; nothing
 *    resolves authority from them any more, and `/settings/roles` has been
 *    hidden since 2026-12-24. Dropping four tables is a separate decision
 *    with no way back, and nothing here needs it.
 *
 * `down` drops the new table. It does not restore the seeded roles — their
 * ids are gone, and re-creating rows with new ids would reattach nothing.
 */
const SEEDED_JOB_ROLES = [
  "Branch Manager",
  "Receptionist",
  "Sample Collector",
  "Technician",
  "Verifier",
  "Accountant",
  "Doctor",
];

export class PerMemberPermissions1760457600000 implements MigrationInterface {
  name = "PerMemberPermissions1760457600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "membership_permissions" (
        "id"            uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"     uuid        NOT NULL,
        "membership_id" uuid        NOT NULL,
        "permission_id" uuid        NOT NULL,
        "created_at"    timestamptz NOT NULL DEFAULT now(),
        "updated_at"    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_membership_permissions" PRIMARY KEY ("id"),
        CONSTRAINT "fk_membership_permissions_membership"
          FOREIGN KEY ("membership_id", "tenant_id")
          REFERENCES "tenant_memberships" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_membership_permissions_permission"
          FOREIGN KEY ("permission_id")
          REFERENCES "permissions" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_membership_permissions_membership_permission"
        ON "membership_permissions" ("membership_id", "permission_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_membership_permissions_permission"
        ON "membership_permissions" ("permission_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_membership_permissions_tenant"
        ON "membership_permissions" ("tenant_id")
    `);

    // Every non-owner membership keeps exactly the access it had a moment
    // ago — the union of its roles' grants, flattened onto the membership.
    await queryRunner.query(`
      INSERT INTO "membership_permissions" ("tenant_id", "membership_id", "permission_id")
      SELECT DISTINCT membership.tenant_id, membership.id, grant_row.permission_id
        FROM "tenant_memberships" membership
        JOIN "membership_roles"  assignment
          ON assignment.membership_id = membership.id
         AND assignment.tenant_id     = membership.tenant_id
        JOIN "role_permissions"  grant_row
          ON grant_row.role_id = assignment.role_id
       WHERE membership.is_owner = false
    `);

    // The seven job roles this system seeded. Their assignments and grants
    // go with them; the rows copied above are what now carries the access.
    await queryRunner.query(
      `
      DELETE FROM "membership_roles"
       WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name" = ANY($1::text[]))
    `,
      [SEEDED_JOB_ROLES],
    );
    await queryRunner.query(
      `
      DELETE FROM "role_permissions"
       WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name" = ANY($1::text[]))
    `,
      [SEEDED_JOB_ROLES],
    );
    await queryRunner.query(`DELETE FROM "roles" WHERE "name" = ANY($1::text[])`, [
      SEEDED_JOB_ROLES,
    ]);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "membership_permissions"`);
  }
}
