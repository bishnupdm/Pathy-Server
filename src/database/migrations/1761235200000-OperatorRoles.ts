import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What each operator may do (docs/SAAS_PLAN.md §4.1, docs/DATABASE.md §50).
 *
 * Everybody already there could do everything, and still can.
 */
export class OperatorRoles1761235200000 implements MigrationInterface {
  name = "OperatorRoles1761235200000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "platform_operators"
        ADD COLUMN "role" varchar(20) NOT NULL DEFAULT 'OWNER',
        ADD CONSTRAINT "ck_platform_operators_role"
          CHECK ("role" IN ('OWNER', 'SUPPORT', 'BILLING', 'VIEWER'))
    `);
    // From here on whoever adds an operator says which.
    await queryRunner.query(`ALTER TABLE "platform_operators" ALTER COLUMN "role" DROP DEFAULT`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "platform_operators" DROP COLUMN "role"`);
  }
}
