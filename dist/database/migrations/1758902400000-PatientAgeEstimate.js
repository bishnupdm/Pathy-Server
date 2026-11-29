export class PatientAgeEstimate1758902400000 {
    name = "PatientAgeEstimate1758902400000";
    async up(queryRunner) {
        await queryRunner.query(`
      ALTER TABLE "patients"
        ADD COLUMN "dob_is_estimated" boolean NOT NULL DEFAULT false
    `);
        await queryRunner.query(`
      ALTER TABLE "patients"
        ADD CONSTRAINT "ck_patients_estimate_needs_dob"
        CHECK ("dob_is_estimated" = false OR "date_of_birth" IS NOT NULL)
    `);
    }
    async down(queryRunner) {
        await queryRunner.query(`
      ALTER TABLE "patients" DROP CONSTRAINT IF EXISTS "ck_patients_estimate_needs_dob"
    `);
        await queryRunner.query(`ALTER TABLE "patients" DROP COLUMN IF EXISTS "dob_is_estimated"`);
    }
}
//# sourceMappingURL=1758902400000-PatientAgeEstimate.js.map