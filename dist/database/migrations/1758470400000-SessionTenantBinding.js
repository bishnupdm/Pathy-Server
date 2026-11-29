export class SessionTenantBinding1758470400000 {
    name = "SessionTenantBinding1758470400000";
    async up(queryRunner) {
        await queryRunner.query(`
      ALTER TABLE "tenant_memberships"
        ADD CONSTRAINT "uq_tenant_memberships_id_user" UNIQUE ("id", "user_id")
    `);
        await queryRunner.query(`ALTER TABLE "sessions" ADD COLUMN "membership_id" uuid`);
        await queryRunner.query(`
      ALTER TABLE "sessions"
        ADD CONSTRAINT "fk_sessions_membership"
        FOREIGN KEY ("membership_id", "user_id")
        REFERENCES "tenant_memberships" ("id", "user_id") ON DELETE CASCADE
    `);
        await queryRunner.query(`CREATE INDEX "ix_sessions_membership" ON "sessions" ("membership_id")`);
    }
    async down(queryRunner) {
        await queryRunner.query(`DROP INDEX IF EXISTS "ix_sessions_membership"`);
        await queryRunner.query(`ALTER TABLE "sessions" DROP CONSTRAINT IF EXISTS "fk_sessions_membership"`);
        await queryRunner.query(`ALTER TABLE "sessions" DROP COLUMN IF EXISTS "membership_id"`);
        await queryRunner.query(`
      ALTER TABLE "tenant_memberships"
        DROP CONSTRAINT IF EXISTS "uq_tenant_memberships_id_user"
    `);
    }
}
//# sourceMappingURL=1758470400000-SessionTenantBinding.js.map