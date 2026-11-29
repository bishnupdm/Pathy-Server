import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Records that a patient's date of birth was derived from a stated age
 * (docs/DATABASE.md §17, §13).
 *
 * ## Why this is needed before Phase 11
 *
 * `reference_ranges` selects on `age_min` / `age_max` / `age_unit`, so
 * interpreting a result requires the patient's age. `patients.date_of_birth`
 * is nullable and has no alternative, which means a walk-in who says "about
 * forty" is currently registered with no age at all — and that is not
 * recoverable later, because nobody writes down what was never asked for.
 *
 * ## Why a flag rather than an age column
 *
 * The obvious alternative is to store `age_value` + `age_unit` alongside the
 * birth date. It is the wrong shape: every reader — reference-range
 * selection, the patient header, a printed report — would then have to
 * branch on which of the two representations a given row happens to carry,
 * and "35 years old" silently becomes wrong the moment a year passes.
 *
 * Instead the server converts a stated age to a date of birth at
 * registration and records *that it did so*. There stays exactly one column
 * to compute an age from, and it keeps ageing correctly. The flag is what
 * stops the derived date being presented as fact: the UI shows "≈ 40 y", and
 * a report can say the age was estimated.
 *
 * ## Why there is no CHECK requiring one of the two
 *
 * Rows registered before this migration may have neither a birth date nor an
 * estimate, and a CHECK would refuse to apply over them. "One of the two" is
 * enforced in `CreatePatientDto` instead, where it is also reversible.
 */
export class PatientAgeEstimate1758902400000 implements MigrationInterface {
  name = "PatientAgeEstimate1758902400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "patients"
        ADD COLUMN "dob_is_estimated" boolean NOT NULL DEFAULT false
    `);

    // An estimate is a statement about the birth date, so it cannot stand
    // without one. Existing rows all default to false, so this holds from
    // the moment it is added.
    await queryRunner.query(`
      ALTER TABLE "patients"
        ADD CONSTRAINT "ck_patients_estimate_needs_dob"
        CHECK ("dob_is_estimated" = false OR "date_of_birth" IS NOT NULL)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "patients" DROP CONSTRAINT IF EXISTS "ck_patients_estimate_needs_dob"
    `);
    await queryRunner.query(`ALTER TABLE "patients" DROP COLUMN IF EXISTS "dob_is_estimated"`);
  }
}
