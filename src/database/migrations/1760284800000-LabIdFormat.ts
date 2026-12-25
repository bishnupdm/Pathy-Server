import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The Lab ID is a number or a letter-and-number code, and nothing else.
 *
 * Asked for directly, 2026-12-25, immediately after the Lab ID was made
 * visible in the log, on the response and on screen
 * (`docs/UI_IMPLEMENTATION_PLAN.md` §AI): *it should be a unique number or
 * combination of letters and numbers only.*
 *
 * `tenants.code` has been globally unique since the first migration. What it
 * had no opinion about was its own shape — any 50 characters, so a
 * laboratory could be identified as `Sunrise Labs (Bandra)`. That identifier
 * is now stamped on every one of their requests and read back in support
 * conversations, so it has to survive being read aloud, typed into a log
 * search and put in a header value.
 *
 * Three decisions worth reading.
 *
 * 1. **The pattern is restated here rather than imported.** A migration is
 *    an immutable snapshot and may not import application code
 *    (`AGENTS.md`) — importing `LAB_ID_PATTERN` would make a rebuild
 *    reproduce today's rule rather than this migration's. The live copy is
 *    `src/tenant/lab-id-format.ts`, and a change to the rule is a new
 *    migration, never an edit to this one.
 *
 * 2. **An existing laboratory is repaired, never locked out.** A CHECK added
 *    over a violating row fails the migration and takes the deployment with
 *    it. So each non-conforming code is rewritten first: uppercased, stripped
 *    of everything the rule excludes, padded if what remains is too short,
 *    and suffixed until it is free. Every rewrite is announced with `RAISE
 *    NOTICE`, because a laboratory's support identifier changing is
 *    something an operator has to be able to read out of the deployment log
 *    — the Lab ID in their old log lines is the old one.
 *
 * 3. **`down` drops the constraint and restores nothing.** The original
 *    codes are not recoverable from the rewritten ones, and a migration that
 *    pretended otherwise would be the more dangerous of the two. Reverting
 *    removes the rule; it does not un-rename a laboratory.
 */
export class LabIdFormat1760284800000 implements MigrationInterface {
  name = "LabIdFormat1760284800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Rewrite anything the constraint below would refuse. The loop is
    // per-row because each candidate has to be checked against the codes
    // that already exist, including ones rewritten earlier in this same run.
    await queryRunner.query(`
      DO $$
      DECLARE
        offender record;
        base text;
        candidate text;
        suffix integer;
      BEGIN
        FOR offender IN
          SELECT id, code FROM tenants WHERE code !~ '^[A-Z0-9]{4,16}$' ORDER BY created_at
        LOOP
          base := left(upper(regexp_replace(offender.code, '[^A-Za-z0-9]', '', 'g')), 16);
          -- Nothing legible survived — a code of punctuation, or an empty
          -- one. 'LAB' plus the suffix loop below gives it a real id rather
          -- than a four-character placeholder nobody could quote.
          IF length(base) < 4 THEN
            base := left('LAB' || base, 16);
          END IF;
          IF length(base) < 4 THEN
            base := rpad(base, 4, '0');
          END IF;

          candidate := base;
          suffix := 1;
          WHILE EXISTS (SELECT 1 FROM tenants other
                         WHERE other.code = candidate AND other.id <> offender.id) LOOP
            candidate := left(base, 16 - length(suffix::text)) || suffix::text;
            suffix := suffix + 1;
          END LOOP;

          UPDATE tenants SET code = candidate WHERE id = offender.id;
          RAISE NOTICE 'Lab ID % is not a valid code and became %', offender.code, candidate;
        END LOOP;
      END $$;
    `);

    await queryRunner.query(`
      ALTER TABLE tenants
        ADD CONSTRAINT ck_tenants_code_format CHECK (code ~ '^[A-Z0-9]{4,16}$')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tenants DROP CONSTRAINT ck_tenants_code_format`);
  }
}
