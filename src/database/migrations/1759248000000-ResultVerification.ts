import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Verification (docs/PHASES.md Phase 11.5, docs/DATABASE.md §25).
 *
 * Phase 11.5 is mostly a lifecycle, and a lifecycle is service code. Two
 * things about it belong in the schema instead, because they are agreements
 * that must hold whatever writes the row.
 *
 * 1. **`results.verified_at`.** A sixth column beyond §25's list, added for
 *    the same kind of reason as the five §25 already documents: the phase
 *    requires turnaround time *measured from reception to verification*,
 *    and there was nowhere to measure it to. `updated_at` is not that
 *    instant — it moves whenever anything touches the row — and
 *    reconstructing it from `result_versions` would not work either,
 *    because verification does not write a version row (see below).
 *
 * 2. **The two constraints tying it to the status.** `verified_by` and
 *    `verified_at` are one fact recorded in two columns, and a result that
 *    knows who signed it but not when is a gap in exactly the record an
 *    inspection asks for. `ck_results_verified_matches_status` then says
 *    the other half: a `VERIFIED` or `RELEASED` row has a verifier, and
 *    nothing else does. That is what makes an amendment's clearing of both
 *    columns non-optional — a re-stated value carrying the previous
 *    verifier's name would be a signature on a number they never saw.
 *
 * ## Why verification writes no `result_versions` row
 *
 * A critical-value acknowledgement is pinned to `results.version`
 * (§26.1), which is how Phase 12.2 asks whether the value that stands
 * *now* was telephoned through. Verification does not change the value, so
 * bumping the version for it would invalidate a call that was correctly
 * made about the very number being verified — and a report that can never
 * be released is worse than one released without ceremony. So a version
 * row is written when a value is **stated or withdrawn**, and the
 * signature lives on the result itself.
 */
export class ResultVerification1759248000000 implements MigrationInterface {
  name = "ResultVerification1759248000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "results" ADD COLUMN "verified_at" timestamptz`);

    await queryRunner.query(`
      ALTER TABLE "results"
        ADD CONSTRAINT "ck_results_verified_pair" CHECK (
          ("verified_by" IS NULL) = ("verified_at" IS NULL)
        )
    `);

    // Equivalence, not implication, in both directions on purpose. A
    // verified result must name its verifier, and a result that is no
    // longer verified — rejected back to the bench, or amended — must not
    // keep one.
    await queryRunner.query(`
      ALTER TABLE "results"
        ADD CONSTRAINT "ck_results_verified_matches_status" CHECK (
          ("status" IN ('VERIFIED', 'RELEASED')) = ("verified_by" IS NOT NULL)
        )
    `);

    // The department worklist joins order lines to the specimen carrying
    // them and asks what has been reported against each. `sample_items`
    // already indexes `(tenant_id, order_item_id)`; this is the other
    // direction of the same question — "which lines is this received
    // specimen still waiting on" — which the worklist asks once per page.
    await queryRunner.query(`
      CREATE INDEX "ix_samples_branch_status_received"
        ON "samples" ("tenant_id", "branch_id", "status", "received_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "ix_samples_branch_status_received"`);

    for (const constraint of ["ck_results_verified_matches_status", "ck_results_verified_pair"]) {
      await queryRunner.query(`ALTER TABLE "results" DROP CONSTRAINT IF EXISTS "${constraint}"`);
    }

    await queryRunner.query(`ALTER TABLE "results" DROP COLUMN IF EXISTS "verified_at"`);
  }
}
