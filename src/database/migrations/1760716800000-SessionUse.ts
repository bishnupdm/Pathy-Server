import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * When a session was first used (docs/API.md §9, docs/OFFLINE_PLAN.md §3.2).
 *
 * It is how a renewal whose answer was lost is told from a stolen token.
 * Sessions open today count as used, so nothing already closed becomes
 * renewable again.
 */
export class SessionUse1760716800000 implements MigrationInterface {
  name = "SessionUse1760716800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "sessions" ADD COLUMN "used_at" timestamptz`);
    await queryRunner.query(`UPDATE "sessions" SET "used_at" = "created_at"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "sessions" DROP COLUMN "used_at"`);
  }
}
