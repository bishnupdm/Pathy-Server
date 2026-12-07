import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Separates "this test needs no specimen" from "nobody has configured one".
 *
 * ## The hole this closes
 *
 * `tests.sample_type_id` is nullable, and `SamplesService.planForOrder`
 * skipped any line whose test had none:
 *
 *     const sampleTypeId = line.test?.sampleTypeId;
 *     if (!sampleTypeId) continue;
 *
 * So one null meant two unrelated things. For a test that genuinely needs no
 * tube that skip is correct. For a test nobody had configured it was silent
 * data loss with a clinical edge: no specimen was planned, so none was
 * drawn, none was received, and `ResultLifecycleService.blockedReason`
 * returned null — because the only thing it had to refuse on was the
 * *presence* of a linked sample that was not yet received. With no linked
 * sample at all there was nothing to wait for, and a result could be entered
 * and verified against a patient from whom nothing had been taken.
 *
 * The two meanings are now different values rather than the same null.
 *
 * ## Why existing rows become `true`
 *
 * A migration cannot know which of an existing catalogue's tests genuinely
 * need no specimen, and the two wrong answers are not symmetric.
 *
 * Defaulting to `false` would assert, for every test already stored, that it
 * needs no tube — reproducing today's behaviour exactly and leaving the hole
 * open while appearing to have closed it. Defaulting to `true` says only
 * that a diagnostic test ordinarily needs a specimen, which is what a
 * laboratory is, and it makes every unconfigured test *visible* as what it
 * is: a test that cannot be ordered until somebody says which tube it needs.
 *
 * **That is a behavioural change and it is deliberate.** After this
 * migration, placing an order containing a test with `requires_specimen =
 * true` and no `sample_type_id` is refused, and the refusal names the tests.
 * A laboratory whose catalogue has no specimen types configured will find
 * ordering blocked until it configures them — which is the honest state of
 * that laboratory, not a regression. The alternative is the silent path
 * above.
 *
 * ## Why no CHECK constraint
 *
 * `requires_specimen = false` beside a left-over `sample_type_id` is
 * inconsistent but harmless: every reader branches on
 * `requires_specimen` first, so the stale id is ignored rather than acted
 * on. A CHECK forbidding the pair would force an update that clears the
 * mapping, destroying the one piece of configuration a laboratory would want
 * back if it changed its mind. Nothing downstream can be made wrong by the
 * pair, so §40's "the database refuses it" standard does not apply here.
 */
export class TestRequiresSpecimen1759680000000 implements MigrationInterface {
  name = "TestRequiresSpecimen1759680000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // NOT NULL DEFAULT true backfills every existing row to true in one
    // statement — see "Why existing rows become `true`" above.
    await queryRunner.query(`
      ALTER TABLE "tests"
        ADD COLUMN "requires_specimen" boolean NOT NULL DEFAULT true
    `);

    // The predicate every reader now asks: a test that needs a tube and
    // names none. Partial, because it is only ever queried for the broken
    // rows and they are the minority once a catalogue is configured.
    await queryRunner.query(`
      CREATE INDEX "ix_tests_specimen_unconfigured"
        ON "tests" ("tenant_id")
        WHERE "requires_specimen" = true AND "sample_type_id" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "ix_tests_specimen_unconfigured"`);
    await queryRunner.query(`ALTER TABLE "tests" DROP COLUMN "requires_specimen"`);
  }
}
