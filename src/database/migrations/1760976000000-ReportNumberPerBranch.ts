import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A report number is unique within its branch, not the laboratory
 * (docs/DATABASE.md §27).
 *
 * It was always counted per branch, so a second branch's first report asked
 * for a number the first branch had used, and was refused. It now follows the
 * order number, which is unique per branch too. No report changes.
 */
export class ReportNumberPerBranch1760976000000 implements MigrationInterface {
  name = "ReportNumberPerBranch1760976000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_reports_tenant_branch_number"
        ON "reports" ("tenant_id", "branch_id", "report_number")
    `);
    await queryRunner.query(`DROP INDEX "uq_reports_tenant_number"`);
  }

  /** Refuses, rather than renumbering, once two branches share a number. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_reports_tenant_number" ON "reports" ("tenant_id", "report_number")
    `);
    await queryRunner.query(`DROP INDEX "uq_reports_tenant_branch_number"`);
  }
}
