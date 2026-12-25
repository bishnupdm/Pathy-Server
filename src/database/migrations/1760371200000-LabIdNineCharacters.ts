import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A Lab ID is nine characters, minted rather than chosen.
 *
 * Asked for directly, 2026-12-25, superseding `LabIdFormat` from earlier the
 * same day: *auto-generated, unique, random, letters and numbers, nine
 * characters.* That migration settled the alphabet — uppercase letters and
 * digits, nothing else — and left the length free (4-16) and the value an
 * operator's to choose. This settles both.
 *
 * It is a second migration rather than an edit to the first, because the
 * first may already have run: a migration that has been applied anywhere is
 * history, and rewriting history is how two databases end up disagreeing
 * about their own schema. `DROP CONSTRAINT IF EXISTS` is what makes this one
 * correct on a database that has the earlier rule and on a fresh one alike.
 *
 * Three decisions worth reading.
 *
 * 1. **The rule is restated, not imported.** A migration may not import
 *    application code (`AGENTS.md`) — importing `LAB_ID_PATTERN` would make a
 *    rebuild reproduce today's rule rather than this migration's. The live
 *    copy is `src/tenant/lab-id-format.ts`. PostgreSQL's regular expressions
 *    have no lookahead, so "at least one letter and at least one digit" is
 *    two further expressions rather than one clever pattern.
 *
 * 2. **Every non-conforming laboratory is re-minted, and told about it.**
 *    A CHECK added over a violating row fails the migration and takes the
 *    deployment with it, so there is no option to leave one alone. The new id
 *    is drawn here rather than derived from the old code — nine characters
 *    cannot be recovered from `ALPHA` by any transformation that is not an
 *    invention — and every rewrite is announced with `RAISE NOTICE`, because
 *    a laboratory's support identifier changing is something an operator has
 *    to read out of the deployment log. Their **old log lines still carry the
 *    old id**; that is the cost of the change, and it is paid once.
 *
 * 3. **`random()` is enough here.** The application's generator uses the
 *    crypto source because it is free in Node; in PL/pgSQL it would mean
 *    depending on pgcrypto. A Lab ID authorises nothing — it is an
 *    identifier printed on a screen, never a secret — so predictability
 *    costs nothing, while an extension this schema does not otherwise need
 *    would cost a deployment prerequisite.
 *
 * `down` drops the constraint and restores no codes. The originals are not
 * recoverable from the ids that replaced them, and a `down` that pretended
 * otherwise would be the more dangerous of the two.
 */
export class LabIdNineCharacters1760371200000 implements MigrationInterface {
  name = "LabIdNineCharacters1760371200000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The earlier, wider rule. Dropped first: a row cannot be brought into
    // line with the new rule while the old one is still being enforced
    // against it, and this migration must also work where it never ran.
    await queryRunner.query(`
      ALTER TABLE tenants DROP CONSTRAINT IF EXISTS ck_tenants_code_format
    `);

    await queryRunner.query(`
      DO $$
      DECLARE
        -- No I, O, 0 or 1: this identifier exists to be transcribed, and
        -- those four are the characters that get transcribed as each other.
        alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        offender record;
        candidate text;
        position integer;
      BEGIN
        FOR offender IN
          SELECT id, code
            FROM tenants
           WHERE code !~ '^[A-Z0-9]{9}$' OR code !~ '[A-Z]' OR code !~ '[0-9]'
           ORDER BY created_at
        LOOP
          LOOP
            candidate := '';
            FOR position IN 1..9 LOOP
              candidate := candidate ||
                substr(alphabet, 1 + floor(random() * length(alphabet))::integer, 1);
            END LOOP;

            EXIT WHEN candidate ~ '[A-Z]'
                  AND candidate ~ '[0-9]'
                  AND NOT EXISTS (SELECT 1 FROM tenants other WHERE other.code = candidate);
          END LOOP;

          UPDATE tenants SET code = candidate WHERE id = offender.id;
          RAISE NOTICE 'Lab ID % did not match the new rule and was re-minted as %',
            offender.code, candidate;
        END LOOP;
      END $$;
    `);

    await queryRunner.query(`
      ALTER TABLE tenants
        ADD CONSTRAINT ck_tenants_code_format
        CHECK (code ~ '^[A-Z0-9]{9}$' AND code ~ '[A-Z]' AND code ~ '[0-9]')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tenants DROP CONSTRAINT ck_tenants_code_format`);
  }
}
