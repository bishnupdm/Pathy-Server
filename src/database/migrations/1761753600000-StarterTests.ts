import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Whose test list a new laboratory starts with a copy of
 * (docs/DATABASE.md §52.1). Null is nobody's: it starts with no tests.
 */
export class StarterTests1761753600000 implements MigrationInterface {
  name = "StarterTests1761753600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "platform_settings" ADD COLUMN "starter_tenant_id" uuid
        CONSTRAINT "fk_platform_settings_starter_tenant"
          REFERENCES "tenants" ("id") ON DELETE SET NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "platform_settings" DROP COLUMN "starter_tenant_id"`);
  }
}
