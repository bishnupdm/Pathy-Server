import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The account owner — one membership per laboratory that holds everything.
 *
 * Asked for directly: the person who signs a laboratory up owns the account,
 * their role is **Account owner**, and they hold every permission. Access for
 * everybody else is configured per member, which is what the next cycle
 * builds; this migration settles who cannot be configured at all.
 *
 * Three decisions worth reading.
 *
 * 1. **A column on the membership, not a role name.** Nothing may be gated
 *    on a role's name — roles are tenant-owned and renameable, which is why
 *    `landing.ts` derives a persona from permissions and never from
 *    `activeTenant.roles`. So ownership is `tenant_memberships.is_owner`,
 *    read on every request exactly as `status` already is, and the role
 *    below is a *label* for it rather than the thing that confers it. The
 *    partial unique index is what makes "one owner per laboratory" a fact of
 *    the schema rather than a rule a service remembers.
 *
 * 2. **`Laboratory Administrator` is renamed, not joined by a twin.** It was
 *    already the role granted every code in the catalogue and the one
 *    `create-tenant` gave the first user, so a second all-permissions role
 *    beside it would be two answers to the same question on a screen whose
 *    whole job is to say who may do what. Existing grants, assignments and
 *    ids are untouched — only the name and description change, and only
 *    where the tenant has no `Account owner` role already.
 *
 * 3. **The backfill names an owner that already existed.** For every
 *    laboratory it is the earliest active membership holding that role: the
 *    one `create-tenant` wrote first. A laboratory whose administrator role
 *    was deleted or reassigned gets no owner, which is correct — this
 *    migration must not invent authority for somebody, and
 *    `tenant:create` can still name one.
 */
export class AccountOwner1760198400000 implements MigrationInterface {
  name = "AccountOwner1760198400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "tenant_memberships"
        ADD COLUMN "is_owner" boolean NOT NULL DEFAULT false
    `);

    // One owner per laboratory, enforced where it cannot be forgotten. A
    // partial index rather than a constraint because the uniqueness only
    // applies to the true rows — every other membership shares `false`.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_tenant_memberships_owner"
        ON "tenant_memberships" ("tenant_id")
        WHERE "is_owner"
    `);

    // Guarded on the target name being free: `uq_roles_tenant_name` would
    // otherwise fail the whole migration for one laboratory that had already
    // created a role called Account owner by hand.
    await queryRunner.query(`
      UPDATE "roles" AS r
         SET "name" = 'Account owner',
             "description" = 'Owns this laboratory account and holds every permission'
       WHERE r."name" = 'Laboratory Administrator'
         AND NOT EXISTS (
           SELECT 1 FROM "roles" AS other
            WHERE other."tenant_id" = r."tenant_id"
              AND other."name" = 'Account owner'
         )
    `);

    await queryRunner.query(`
      UPDATE "tenant_memberships" AS m
         SET "is_owner" = true
       WHERE m."id" IN (
         SELECT DISTINCT ON (candidate."tenant_id") candidate."id"
           FROM "tenant_memberships" AS candidate
           JOIN "membership_roles" AS assignment
             ON assignment."membership_id" = candidate."id"
            AND assignment."tenant_id" = candidate."tenant_id"
           JOIN "roles" AS role
             ON role."id" = assignment."role_id"
            AND role."tenant_id" = assignment."tenant_id"
          WHERE role."name" = 'Account owner'
            AND candidate."status" = 'ACTIVE'
          ORDER BY candidate."tenant_id", candidate."created_at", candidate."id"
       )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "roles" AS r
         SET "name" = 'Laboratory Administrator',
             "description" = 'Manages laboratory configuration, users, roles and branches'
       WHERE r."name" = 'Account owner'
         AND NOT EXISTS (
           SELECT 1 FROM "roles" AS other
            WHERE other."tenant_id" = r."tenant_id"
              AND other."name" = 'Laboratory Administrator'
         )
    `);

    await queryRunner.query(`DROP INDEX IF EXISTS "uq_tenant_memberships_owner"`);
    await queryRunner.query(`ALTER TABLE "tenant_memberships" DROP COLUMN "is_owner"`);
  }
}
