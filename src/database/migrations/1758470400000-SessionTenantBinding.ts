import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Binds a session to the tenant membership it is operating under
 * (docs/PHASES.md §10).
 *
 * The active tenant is server-side state, not a value the client sends. A
 * request's tenant is read from its session row, so there is no
 * client-supplied `tenantId` anywhere in the authorisation path
 * (docs/MULTI_TENANCY.md §7).
 *
 * The foreign key is composite — `(membership_id, user_id)` — so PostgreSQL
 * guarantees two things that would otherwise be code's job to remember:
 * the membership exists, and it belongs to *this session's user*. A session
 * carrying someone else's membership cannot be written at all.
 *
 * `membership_id` is nullable because authentication and tenant selection are
 * separate steps: a user with several laboratories signs in first and chooses
 * afterwards. Under MATCH SIMPLE a NULL leaves the constraint unchecked,
 * which is exactly the intent — no membership claimed, nothing to verify.
 */
export class SessionTenantBinding1758470400000 implements MigrationInterface {
  name = "SessionTenantBinding1758470400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Foreign-key target. The existing unique index is (tenant_id, user_id);
    // this names the pair the session references.
    await queryRunner.query(`
      ALTER TABLE "tenant_memberships"
        ADD CONSTRAINT "uq_tenant_memberships_id_user" UNIQUE ("id", "user_id")
    `);

    await queryRunner.query(`ALTER TABLE "sessions" ADD COLUMN "membership_id" uuid`);

    // CASCADE: a session is "this user, working in this laboratory". If the
    // membership is deleted the session has no meaning left, so it goes with
    // it rather than lingering as a credential for a tenancy that ended.
    await queryRunner.query(`
      ALTER TABLE "sessions"
        ADD CONSTRAINT "fk_sessions_membership"
        FOREIGN KEY ("membership_id", "user_id")
        REFERENCES "tenant_memberships" ("id", "user_id") ON DELETE CASCADE
    `);

    await queryRunner.query(
      `CREATE INDEX "ix_sessions_membership" ON "sessions" ("membership_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "ix_sessions_membership"`);
    await queryRunner.query(
      `ALTER TABLE "sessions" DROP CONSTRAINT IF EXISTS "fk_sessions_membership"`,
    );
    await queryRunner.query(`ALTER TABLE "sessions" DROP COLUMN IF EXISTS "membership_id"`);
    await queryRunner.query(`
      ALTER TABLE "tenant_memberships"
        DROP CONSTRAINT IF EXISTS "uq_tenant_memberships_id_user"
    `);
  }
}
