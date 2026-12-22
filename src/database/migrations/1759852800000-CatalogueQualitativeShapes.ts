import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Gives the seeded catalogue's qualitative tests a shape a result can be
 * entered into.
 *
 * ## What was wrong
 *
 * Every one of the 153 parameters this project seeded is `NUMERIC` and there
 * is not a single `test_parameter_options` row anywhere, so three different
 * defects share one cause:
 *
 * **Eight tests are `NARRATIVE` with dead `NUMERIC` parameters.**
 * `BLOOD-GROUP`, `UPT`, `MALARIA`, `HIV`, `HBSAG`, `VDRL`, `DENGUE-NS1` and
 * `DENGUE-IGG-IGM` answer closed questions — A/B/AB/O, Reactive or not — and
 * a `NARRATIVE` test stores its result in `narrative_results` as prose. So
 * "Non-reactive" on an HIV screen is free text, one keystroke from
 * "Non-reacive", and nothing downstream can tell the two apart. Their
 * parameters were never read at all: a narrative result does not consult
 * `test_parameters` (AGENTS.md — read `result_type`, never infer the
 * discipline from whether a test has parameters).
 *
 * **`URINE-RE` asks ten questions where a urine report asks eighteen.** Bile
 * salts, bile pigments, urobilinogen, nitrite, chyle, casts, crystals and
 * bacteria had nowhere to go, and colour, appearance, protein, glucose and
 * ketones were numeric fields nobody can type an answer into.
 *
 * **`STOOL-RE` is one free-text field** against a routine stool examination's
 * seventeen separate findings.
 *
 * ## Why this is a migration and not Master data → Tests
 *
 * These rows are a defect in what this project seeded, not configuration a
 * laboratory chose. Repairing them by hand, per tenant, through a screen,
 * means the defect survives wherever somebody does not get to it.
 *
 * It is data rather than schema, which the README's "every schema change is a
 * migration" does not cover either way. The precedent for a migration writing
 * to this table is `TestRequiresSpecimen`, which backfilled `tests` and said
 * plainly that it was changing behaviour.
 *
 * ## The fingerprint guard, which is the important part
 *
 * Matching on `code = 'URINE-RE'` alone would be wrong. Test codes are the
 * laboratory's, not ours — a tenant that has configured its own urine panel
 * under the same obvious code would have eight parameters injected into it
 * by a deployment, with no screen having been touched and nobody able to see
 * why.
 *
 * So a test is repaired only when its parameter-code set is **still exactly**
 * what the seed created. Any addition, removal or rename means somebody has
 * worked on it, and this migration leaves it alone and silently does nothing.
 * On a laboratory that configured its catalogue itself, the whole migration
 * is a no-op.
 *
 * ## The second guard: nothing with a result is touched
 *
 * `tests.result_type` decides which of the three result tables a value is
 * written to and which entry screen opens. Flipping it under stored results
 * would leave those results in a table nothing writes to any more — readable
 * through `order_item_results`, but no longer amendable through the screen
 * that made them. So a test carrying any row in `results`,
 * `narrative_results` or `micro_results` is excluded from the repair
 * entirely, and reported by nothing: it simply keeps the shape its results
 * were entered under. At the time of writing all ten are unused, and eight
 * order lines exist against three of them with no result yet.
 *
 * ## What is deliberately not here
 *
 * **No reference ranges.** `ReferenceRangesService.supersede` is the only
 * thing that publishes a range and a migration must not become a second one.
 * The two new numeric parameters (`SRBC`, `SPUS`) arrive without a range,
 * which is an ordinary supported state, and get one from Master data → Tests.
 *
 * **No VDRL titre.** A reactive VDRL is reported with a dilution, so that
 * test wants a `TEXT` titre parameter beside its result. It is a real gap and
 * not one of the three this migration was asked to close.
 *
 * **`STOOL_FINDINGS` is repurposed, not dropped.** It becomes the panel's
 * free-text `Remarks` field at the end. `results.fk_results_parameter` is
 * `ON DELETE RESTRICT`, and keeping the row means this migration deletes no
 * parameter at all — on the way up.
 *
 * ## Reverting
 *
 * `down()` restores the result types, the data types, the names and the
 * display order, and deletes the parameters and options added here — keyed by
 * code, with no fingerprint check, because the fingerprint it would need is
 * the one `up()` produced and a laboratory may since have edited it. If a
 * result has been entered against a parameter added here, RESTRICT raises
 * SQLSTATE 23001 and the revert fails rather than destroying it. That is the
 * intended behaviour: at that point the shape is in use and reverting it is
 * not a schema decision any more.
 */
export class CatalogueQualitativeShapes1759852800000 implements MigrationInterface {
  name = "CatalogueQualitativeShapes1759852800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The tests this may touch: still shaped exactly as the seed left them,
    // and carrying no result of any kind. Dropped at COMMIT, so a failed
    // migration leaves nothing behind.
    //
    // The drop is defensive. TypeORM's default `transaction: "all"` runs
    // every pending migration in ONE transaction, so `ON COMMIT DROP` does
    // not fire between them and a re-run in the same session would collide.
    await queryRunner.query(`DROP TABLE IF EXISTS "repairable"`);
    await queryRunner.query(`
      CREATE TEMP TABLE "repairable" ON COMMIT DROP AS
      SELECT t."id", t."tenant_id", t."code"
        FROM "tests" t
        JOIN (VALUES
          ('URINE-RE',       'UCOLOUR,UAPPEAR,USG,UPH,UPROTEIN,UGLUCOSE,UKETONE,UPUS,URBC,UEPI'),
          ('STOOL-RE',       'STOOL_FINDINGS'),
          ('BLOOD-GROUP',    'ABO,RH'),
          ('UPT',            'UPT_RESULT'),
          ('MALARIA',        'MALARIA_RESULT'),
          ('HIV',            'HIV_RESULT'),
          ('HBSAG',          'HBSAG_RESULT'),
          ('VDRL',           'VDRL_RESULT'),
          ('DENGUE-NS1',     'NS1_RESULT'),
          ('DENGUE-IGG-IGM', 'DENGUE_IGG,DENGUE_IGM')
        ) AS seed("code", "fingerprint") ON seed."code" = t."code"
       WHERE (
               SELECT string_agg(p."code", ',' ORDER BY p."code")
                 FROM "test_parameters" p
                WHERE p."test_id" = t."id"
             ) IS NOT DISTINCT FROM (
               SELECT string_agg(x, ',' ORDER BY x)
                 FROM unnest(string_to_array(seed."fingerprint", ',')) AS x
             )
         AND NOT EXISTS (
               SELECT 1
                 FROM "order_items" oi
                WHERE oi."test_id" = t."id"
                  AND (   EXISTS (SELECT 1 FROM "results"           r  WHERE r."order_item_id"  = oi."id")
                       OR EXISTS (SELECT 1 FROM "narrative_results" nr WHERE nr."order_item_id" = oi."id")
                       OR EXISTS (SELECT 1 FROM "micro_results"     mr WHERE mr."order_item_id" = oi."id"))
             )
    `);

    // The nine NARRATIVE tests become QUANTITATIVE. URINE-RE is already
    // QUANTITATIVE and is excluded by the predicate rather than by a list.
    await queryRunner.query(`
      UPDATE "tests" t
         SET "result_type" = 'QUANTITATIVE'
        FROM "repairable" r
       WHERE r."id" = t."id"
         AND t."result_type" = 'NARRATIVE'
    `);

    // Existing parameters: their real data type, and the order a report
    // prints them in once the new ones are interleaved.
    await queryRunner.query(`
      UPDATE "test_parameters" p
         SET "data_type"     = v."data_type",
             "name"          = COALESCE(v."name", p."name"),
             "display_order" = v."ord",
             "updated_at"    = now()
        FROM "repairable" r
        JOIN (VALUES
          ('URINE-RE',       'UCOLOUR',        'OPTION',  NULL::varchar, 1),
          ('URINE-RE',       'UAPPEAR',        'OPTION',  NULL,          2),
          ('URINE-RE',       'USG',            'NUMERIC', NULL,          3),
          ('URINE-RE',       'UPH',            'NUMERIC', NULL,          4),
          ('URINE-RE',       'UPROTEIN',       'OPTION',  NULL,          5),
          ('URINE-RE',       'UGLUCOSE',       'OPTION',  NULL,          6),
          ('URINE-RE',       'UKETONE',        'OPTION',  NULL,          7),
          ('URINE-RE',       'UPUS',           'NUMERIC', NULL,         13),
          ('URINE-RE',       'URBC',           'NUMERIC', NULL,         14),
          ('URINE-RE',       'UEPI',           'NUMERIC', NULL,         15),
          ('STOOL-RE',       'STOOL_FINDINGS', 'TEXT',    'Remarks',    18),
          ('BLOOD-GROUP',    'ABO',            'OPTION',  NULL,          1),
          ('BLOOD-GROUP',    'RH',             'OPTION',  NULL,          2),
          ('UPT',            'UPT_RESULT',     'OPTION',  NULL,          1),
          ('MALARIA',        'MALARIA_RESULT', 'OPTION',  NULL,          1),
          ('HIV',            'HIV_RESULT',     'OPTION',  NULL,          1),
          ('HBSAG',          'HBSAG_RESULT',   'OPTION',  NULL,          1),
          ('VDRL',           'VDRL_RESULT',    'OPTION',  NULL,          1),
          ('DENGUE-NS1',     'NS1_RESULT',     'OPTION',  NULL,          1),
          ('DENGUE-IGG-IGM', 'DENGUE_IGG',     'OPTION',  NULL,          1),
          ('DENGUE-IGG-IGM', 'DENGUE_IGM',     'OPTION',  NULL,          2)
        ) AS v("test_code", "code", "data_type", "name", "ord") ON v."test_code" = r."code"
       WHERE p."test_id" = r."id"
         AND p."code"    = v."code"
    `);

    // The questions the two clinical-pathology panels could not ask.
    await queryRunner.query(`
      INSERT INTO "test_parameters" ("tenant_id", "test_id", "name", "code", "data_type", "unit", "display_order")
      SELECT r."tenant_id", r."id", v."name", v."code", v."data_type", v."unit", v."ord"
        FROM "repairable" r
        JOIN (VALUES
          ('URINE-RE', 'UBILESALT', 'Bile Salts',                'OPTION',  NULL::varchar,  8),
          ('URINE-RE', 'UBILEPIG',  'Bile Pigments',             'OPTION',  NULL,           9),
          ('URINE-RE', 'UUROBIL',   'Urobilinogen',              'OPTION',  NULL,          10),
          ('URINE-RE', 'UNITRITE',  'Nitrite',                   'OPTION',  NULL,          11),
          ('URINE-RE', 'UCHYLE',    'Chyle',                     'OPTION',  NULL,          12),
          ('URINE-RE', 'UCASTS',    'Casts',                     'TEXT',    NULL,          16),
          ('URINE-RE', 'UCRYSTALS', 'Crystals',                  'TEXT',    NULL,          17),
          ('URINE-RE', 'UBACTERIA', 'Bacteria',                  'OPTION',  NULL,          18),
          ('STOOL-RE', 'SCOLOUR',   'Colour',                    'OPTION',  NULL,           1),
          ('STOOL-RE', 'SCONSIST',  'Consistency',               'OPTION',  NULL,           2),
          ('STOOL-RE', 'SREACTION', 'Reaction',                  'OPTION',  NULL,           3),
          ('STOOL-RE', 'SBLOOD',    'Blood',                     'OPTION',  NULL,           4),
          ('STOOL-RE', 'SMUCUS',    'Mucus',                     'OPTION',  NULL,           5),
          ('STOOL-RE', 'SCYSTS',    'Cysts',                     'TEXT',    NULL,           6),
          ('STOOL-RE', 'STROPH',    'Trophozoites',              'TEXT',    NULL,           7),
          ('STOOL-RE', 'SOVA',      'Ova',                       'TEXT',    NULL,           8),
          ('STOOL-RE', 'SLARVA',    'Larva',                     'TEXT',    NULL,           9),
          ('STOOL-RE', 'SRBC',      'RBC',                       'NUMERIC', 'cells/HPF',   10),
          ('STOOL-RE', 'SPUS',      'Pus Cells',                 'NUMERIC', 'cells/HPF',   11),
          ('STOOL-RE', 'SMACRO',    'Macrophages',               'OPTION',  NULL,          12),
          ('STOOL-RE', 'SEPI',      'Epithelial Cells',          'OPTION',  NULL,          13),
          ('STOOL-RE', 'SCLC',      'Charcot-Leyden Crystals',   'OPTION',  NULL,          14),
          ('STOOL-RE', 'SFOOD',     'Undigested Food Remnants',  'OPTION',  NULL,          15),
          ('STOOL-RE', 'SFLORA',    'Bacterial Flora',           'OPTION',  NULL,          16),
          ('STOOL-RE', 'SFUNGUS',   'Fungal Elements',           'OPTION',  NULL,          17)
        ) AS v("test_code", "code", "name", "data_type", "unit", "ord") ON v."test_code" = r."code"
       WHERE NOT EXISTS (
               SELECT 1 FROM "test_parameters" p
                WHERE p."test_id" = r."id" AND p."code" = v."code"
             )
    `);

    // The answer sets. Every one is closed by the question it answers; where
    // the answer is a description rather than a choice the parameter is TEXT
    // above and appears nowhere here.
    await queryRunner.query(`
      INSERT INTO "test_parameter_options" ("tenant_id", "test_parameter_id", "value", "display_order")
      SELECT p."tenant_id", p."id", v."value", v."ord"
        FROM "repairable" r
        JOIN "test_parameters" p ON p."test_id" = r."id"
        JOIN (VALUES
          ('URINE-RE',       'UCOLOUR',        'Colourless',                         1),
          ('URINE-RE',       'UCOLOUR',        'Pale yellow',                        2),
          ('URINE-RE',       'UCOLOUR',        'Straw',                              3),
          ('URINE-RE',       'UCOLOUR',        'Yellow',                             4),
          ('URINE-RE',       'UCOLOUR',        'Dark yellow',                        5),
          ('URINE-RE',       'UCOLOUR',        'Amber',                              6),
          ('URINE-RE',       'UCOLOUR',        'Red',                                7),
          ('URINE-RE',       'UCOLOUR',        'Brown',                              8),
          ('URINE-RE',       'UAPPEAR',        'Clear',                              1),
          ('URINE-RE',       'UAPPEAR',        'Slightly turbid',                    2),
          ('URINE-RE',       'UAPPEAR',        'Turbid',                             3),
          ('URINE-RE',       'UPROTEIN',       'Nil',                                1),
          ('URINE-RE',       'UPROTEIN',       'Trace',                              2),
          ('URINE-RE',       'UPROTEIN',       '1+',                                 3),
          ('URINE-RE',       'UPROTEIN',       '2+',                                 4),
          ('URINE-RE',       'UPROTEIN',       '3+',                                 5),
          ('URINE-RE',       'UPROTEIN',       '4+',                                 6),
          ('URINE-RE',       'UGLUCOSE',       'Nil',                                1),
          ('URINE-RE',       'UGLUCOSE',       'Trace',                              2),
          ('URINE-RE',       'UGLUCOSE',       '1+',                                 3),
          ('URINE-RE',       'UGLUCOSE',       '2+',                                 4),
          ('URINE-RE',       'UGLUCOSE',       '3+',                                 5),
          ('URINE-RE',       'UGLUCOSE',       '4+',                                 6),
          ('URINE-RE',       'UKETONE',        'Nil',                                1),
          ('URINE-RE',       'UKETONE',        'Trace',                              2),
          ('URINE-RE',       'UKETONE',        '1+',                                 3),
          ('URINE-RE',       'UKETONE',        '2+',                                 4),
          ('URINE-RE',       'UKETONE',        '3+',                                 5),
          ('URINE-RE',       'UBILESALT',      'Absent',                             1),
          ('URINE-RE',       'UBILESALT',      'Present',                            2),
          ('URINE-RE',       'UBILEPIG',       'Absent',                             1),
          ('URINE-RE',       'UBILEPIG',       'Present',                            2),
          ('URINE-RE',       'UUROBIL',        'Normal',                             1),
          ('URINE-RE',       'UUROBIL',        'Increased',                          2),
          ('URINE-RE',       'UUROBIL',        'Absent',                             3),
          ('URINE-RE',       'UNITRITE',       'Negative',                           1),
          ('URINE-RE',       'UNITRITE',       'Positive',                           2),
          ('URINE-RE',       'UCHYLE',         'Absent',                             1),
          ('URINE-RE',       'UCHYLE',         'Present',                            2),
          ('URINE-RE',       'UBACTERIA',      'Absent',                             1),
          ('URINE-RE',       'UBACTERIA',      'Occasional',                         2),
          ('URINE-RE',       'UBACTERIA',      'Numerous',                           3),
          ('STOOL-RE',       'SCOLOUR',        'Brown',                              1),
          ('STOOL-RE',       'SCOLOUR',        'Yellow',                             2),
          ('STOOL-RE',       'SCOLOUR',        'Green',                              3),
          ('STOOL-RE',       'SCOLOUR',        'Black',                              4),
          ('STOOL-RE',       'SCOLOUR',        'Pale / clay',                        5),
          ('STOOL-RE',       'SCOLOUR',        'Red',                                6),
          ('STOOL-RE',       'SCONSIST',       'Formed',                             1),
          ('STOOL-RE',       'SCONSIST',       'Semi-formed',                        2),
          ('STOOL-RE',       'SCONSIST',       'Soft',                               3),
          ('STOOL-RE',       'SCONSIST',       'Loose',                              4),
          ('STOOL-RE',       'SCONSIST',       'Watery',                             5),
          ('STOOL-RE',       'SCONSIST',       'Hard',                               6),
          ('STOOL-RE',       'SREACTION',      'Acidic',                             1),
          ('STOOL-RE',       'SREACTION',      'Neutral',                            2),
          ('STOOL-RE',       'SREACTION',      'Alkaline',                           3),
          ('STOOL-RE',       'SBLOOD',         'Absent',                             1),
          ('STOOL-RE',       'SBLOOD',         'Present',                            2),
          ('STOOL-RE',       'SMUCUS',         'Absent',                             1),
          ('STOOL-RE',       'SMUCUS',         'Present',                            2),
          ('STOOL-RE',       'SMACRO',         'Absent',                             1),
          ('STOOL-RE',       'SMACRO',         'Present',                            2),
          ('STOOL-RE',       'SEPI',           'Absent',                             1),
          ('STOOL-RE',       'SEPI',           'Occasional',                         2),
          ('STOOL-RE',       'SEPI',           'Numerous',                           3),
          ('STOOL-RE',       'SCLC',           'Absent',                             1),
          ('STOOL-RE',       'SCLC',           'Present',                            2),
          ('STOOL-RE',       'SFOOD',          'Absent',                             1),
          ('STOOL-RE',       'SFOOD',          'Present',                            2),
          ('STOOL-RE',       'SFLORA',         'Normal',                             1),
          ('STOOL-RE',       'SFLORA',         'Reduced',                            2),
          ('STOOL-RE',       'SFLORA',         'Increased',                          3),
          ('STOOL-RE',       'SFUNGUS',        'Absent',                             1),
          ('STOOL-RE',       'SFUNGUS',        'Present',                            2),
          ('BLOOD-GROUP',    'ABO',            'A',                                  1),
          ('BLOOD-GROUP',    'ABO',            'B',                                  2),
          ('BLOOD-GROUP',    'ABO',            'AB',                                 3),
          ('BLOOD-GROUP',    'ABO',            'O',                                  4),
          ('BLOOD-GROUP',    'RH',             'Positive',                           1),
          ('BLOOD-GROUP',    'RH',             'Negative',                           2),
          ('UPT',            'UPT_RESULT',     'Negative',                           1),
          ('UPT',            'UPT_RESULT',     'Positive',                           2),
          ('MALARIA',        'MALARIA_RESULT', 'Not detected',                       1),
          ('MALARIA',        'MALARIA_RESULT', 'Plasmodium falciparum',              2),
          ('MALARIA',        'MALARIA_RESULT', 'Plasmodium vivax',                   3),
          ('MALARIA',        'MALARIA_RESULT', 'Mixed (P. falciparum and P. vivax)', 4),
          ('HIV',            'HIV_RESULT',     'Non-reactive',                       1),
          ('HIV',            'HIV_RESULT',     'Reactive',                           2),
          ('HBSAG',          'HBSAG_RESULT',   'Non-reactive',                       1),
          ('HBSAG',          'HBSAG_RESULT',   'Reactive',                           2),
          ('VDRL',           'VDRL_RESULT',    'Non-reactive',                       1),
          ('VDRL',           'VDRL_RESULT',    'Reactive',                           2),
          ('DENGUE-NS1',     'NS1_RESULT',     'Non-reactive',                       1),
          ('DENGUE-NS1',     'NS1_RESULT',     'Reactive',                           2),
          ('DENGUE-IGG-IGM', 'DENGUE_IGG',     'Non-reactive',                       1),
          ('DENGUE-IGG-IGM', 'DENGUE_IGG',     'Reactive',                           2),
          ('DENGUE-IGG-IGM', 'DENGUE_IGM',     'Non-reactive',                       1),
          ('DENGUE-IGG-IGM', 'DENGUE_IGM',     'Reactive',                           2)
        ) AS v("test_code", "param_code", "value", "ord")
          ON v."test_code" = r."code" AND v."param_code" = p."code"
       WHERE p."data_type" = 'OPTION'
         AND NOT EXISTS (
               SELECT 1 FROM "test_parameter_options" o
                WHERE o."test_parameter_id" = p."id" AND o."value" = v."value"
             )
    `);

    // `tests.version` is optimistic concurrency (docs/DATABASE.md §38). A
    // client holding a copy of one of these tests from before the repair must
    // not be able to write over it without having seen this.
    await queryRunner.query(`
      UPDATE "tests" t
         SET "version" = t."version" + 1, "updated_at" = now()
        FROM "repairable" r
       WHERE r."id" = t."id"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Options first: they cascade from the parameters below, but deleting
    // them explicitly keeps the reverse order honest for the parameters that
    // are kept rather than dropped.
    await queryRunner.query(`
      DELETE FROM "test_parameter_options" o
       USING "test_parameters" p, "tests" t
       WHERE o."test_parameter_id" = p."id"
         AND p."test_id"           = t."id"
         AND t."code" IN ('URINE-RE', 'STOOL-RE', 'BLOOD-GROUP', 'UPT', 'MALARIA',
                          'HIV', 'HBSAG', 'VDRL', 'DENGUE-NS1', 'DENGUE-IGG-IGM')
    `);

    // Added parameters. RESTRICT on `results.fk_results_parameter` raises
    // SQLSTATE 23001 if one of these now carries a value, which fails the
    // revert rather than destroying it — see the note above.
    await queryRunner.query(`
      DELETE FROM "test_parameters" p
       USING "tests" t
       WHERE p."test_id" = t."id"
         AND (
               (t."code" = 'URINE-RE' AND p."code" IN
                 ('UBILESALT', 'UBILEPIG', 'UUROBIL', 'UNITRITE', 'UCHYLE',
                  'UCASTS', 'UCRYSTALS', 'UBACTERIA'))
            OR (t."code" = 'STOOL-RE' AND p."code" IN
                 ('SCOLOUR', 'SCONSIST', 'SREACTION', 'SBLOOD', 'SMUCUS', 'SCYSTS',
                  'STROPH', 'SOVA', 'SLARVA', 'SRBC', 'SPUS', 'SMACRO', 'SEPI',
                  'SCLC', 'SFOOD', 'SFLORA', 'SFUNGUS'))
             )
    `);

    // The kept parameters, back to the shape the seed left them in.
    await queryRunner.query(`
      UPDATE "test_parameters" p
         SET "data_type"     = 'NUMERIC',
             "name"          = COALESCE(v."name", p."name"),
             "display_order" = v."ord",
             "updated_at"    = now()
        FROM "tests" t
        JOIN (VALUES
          ('URINE-RE',       'UCOLOUR',        NULL::varchar,     1),
          ('URINE-RE',       'UAPPEAR',        NULL,              2),
          ('URINE-RE',       'USG',            NULL,              3),
          ('URINE-RE',       'UPH',            NULL,              4),
          ('URINE-RE',       'UPROTEIN',       NULL,              5),
          ('URINE-RE',       'UGLUCOSE',       NULL,              6),
          ('URINE-RE',       'UKETONE',        NULL,              7),
          ('URINE-RE',       'UPUS',           NULL,              8),
          ('URINE-RE',       'URBC',           NULL,              9),
          ('URINE-RE',       'UEPI',           NULL,             10),
          ('STOOL-RE',       'STOOL_FINDINGS', 'Stool Findings',  1),
          ('BLOOD-GROUP',    'ABO',            NULL,              1),
          ('BLOOD-GROUP',    'RH',             NULL,              2),
          ('UPT',            'UPT_RESULT',     NULL,              1),
          ('MALARIA',        'MALARIA_RESULT', NULL,              1),
          ('HIV',            'HIV_RESULT',     NULL,              1),
          ('HBSAG',          'HBSAG_RESULT',   NULL,              1),
          ('VDRL',           'VDRL_RESULT',    NULL,              1),
          ('DENGUE-NS1',     'NS1_RESULT',     NULL,              1),
          ('DENGUE-IGG-IGM', 'DENGUE_IGG',     NULL,              1),
          ('DENGUE-IGG-IGM', 'DENGUE_IGM',     NULL,              2)
        ) AS v("test_code", "code", "name", "ord") ON v."test_code" = t."code"
       WHERE p."test_id" = t."id"
         AND p."code"    = v."code"
    `);

    // URINE-RE is not here: it was QUANTITATIVE before this migration too.
    await queryRunner.query(`
      UPDATE "tests"
         SET "result_type" = 'NARRATIVE',
             "version"     = "version" + 1,
             "updated_at"  = now()
       WHERE "code" IN ('STOOL-RE', 'BLOOD-GROUP', 'UPT', 'MALARIA',
                        'HIV', 'HBSAG', 'VDRL', 'DENGUE-NS1', 'DENGUE-IGG-IGM')
    `);

    await queryRunner.query(`
      UPDATE "tests"
         SET "version" = "version" + 1, "updated_at" = now()
       WHERE "code" = 'URINE-RE'
    `);
  }
}
