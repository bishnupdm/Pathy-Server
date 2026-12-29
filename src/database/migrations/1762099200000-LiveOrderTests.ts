import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A test taken off a case can be added to it again (docs/DATABASE.md §20).
 *
 * The rule that a test appears once on a case counted the lines taken off it as
 * well, so the second time was refused. It now counts only the lines that stand.
 *
 * Going back fails if any case has used this, rather than deleting a line.
 */
export class LiveOrderTests1762099200000 implements MigrationInterface {
  name = "LiveOrderTests1762099200000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_order_items_live_test"
        ON "order_items" ("order_id", "test_id")
        WHERE "test_id" IS NOT NULL AND "status" <> 'CANCELLED'
    `);
    await queryRunner.query(`DROP INDEX "uq_order_items_order_test"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_order_items_order_test"
        ON "order_items" ("order_id", "test_id")
        WHERE "test_id" IS NOT NULL
    `);
    await queryRunner.query(`DROP INDEX "uq_order_items_live_test"`);
  }
}
