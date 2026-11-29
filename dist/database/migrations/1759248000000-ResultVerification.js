export class ResultVerification1759248000000 {
    name = "ResultVerification1759248000000";
    async up(queryRunner) {
        await queryRunner.query(`ALTER TABLE "results" ADD COLUMN "verified_at" timestamptz`);
        await queryRunner.query(`
      ALTER TABLE "results"
        ADD CONSTRAINT "ck_results_verified_pair" CHECK (
          ("verified_by" IS NULL) = ("verified_at" IS NULL)
        )
    `);
        await queryRunner.query(`
      ALTER TABLE "results"
        ADD CONSTRAINT "ck_results_verified_matches_status" CHECK (
          ("status" IN ('VERIFIED', 'RELEASED')) = ("verified_by" IS NOT NULL)
        )
    `);
        await queryRunner.query(`
      CREATE INDEX "ix_samples_branch_status_received"
        ON "samples" ("tenant_id", "branch_id", "status", "received_at")
    `);
    }
    async down(queryRunner) {
        await queryRunner.query(`DROP INDEX IF EXISTS "ix_samples_branch_status_received"`);
        for (const constraint of ["ck_results_verified_matches_status", "ck_results_verified_pair"]) {
            await queryRunner.query(`ALTER TABLE "results" DROP CONSTRAINT IF EXISTS "${constraint}"`);
        }
        await queryRunner.query(`ALTER TABLE "results" DROP COLUMN IF EXISTS "verified_at"`);
    }
}
//# sourceMappingURL=1759248000000-ResultVerification.js.map