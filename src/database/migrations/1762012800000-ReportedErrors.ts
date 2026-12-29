import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A ticket about something that broke says what broke (docs/DATABASE.md §55).
 *
 * The error's own `last_request_id` moves on when it happens again, so the ticket
 * keeps the one it was raised with, and which error it was.
 */
export class ReportedErrors1762012800000 implements MigrationInterface {
  name = "ReportedErrors1762012800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "support_tickets"
        ADD COLUMN "reference" varchar(128),
        ADD COLUMN "error_id" uuid,
        -- Errors are forgotten after 90 days, and tickets are not.
        ADD CONSTRAINT "fk_support_tickets_error" FOREIGN KEY ("error_id")
          REFERENCES "server_errors" ("id") ON DELETE SET NULL
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_support_tickets_error" ON "support_tickets" ("error_id")
        WHERE "error_id" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "support_tickets" DROP COLUMN "error_id", DROP COLUMN "reference"
    `);
  }
}
