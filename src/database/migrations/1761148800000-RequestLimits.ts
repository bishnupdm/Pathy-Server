import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Counting requests, and listing what broke (docs/DATABASE.md §51).
 */
export class RequestLimits1761148800000 implements MigrationInterface {
  name = "RequestLimits1761148800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // UNLOGGED: written on every request and worth nothing a minute later, so
    // it skips the write-ahead log. A database that restarts empties it, which
    // gives everybody a fresh minute.
    await queryRunner.query(`
      CREATE UNLOGGED TABLE "request_counts" (
        "key"            varchar(80) NOT NULL,
        "count"          integer     NOT NULL,
        "window_ends_at" timestamptz NOT NULL,
        CONSTRAINT "pk_request_counts" PRIMARY KEY ("key")
      )
    `);

    // `lab_id` is the text a person quotes and not a key: the list outlives a
    // laboratory that is deleted. Empty means nobody was signed in to one.
    await queryRunner.query(`
      CREATE TABLE "server_errors" (
        "id"              uuid         NOT NULL DEFAULT gen_random_uuid(),
        "fingerprint"     varchar(64)  NOT NULL,
        "lab_id"          varchar(50)  NOT NULL DEFAULT '',
        "happened_in"     varchar(300) NOT NULL,
        "kind"            varchar(120) NOT NULL,
        "place"           varchar(300) NOT NULL DEFAULT '',
        "times"           integer      NOT NULL DEFAULT 1,
        "last_request_id" varchar(100),
        "first_at"        timestamptz  NOT NULL DEFAULT now(),
        "last_at"         timestamptz  NOT NULL DEFAULT now(),
        "resolved_at"     timestamptz,
        CONSTRAINT "pk_server_errors" PRIMARY KEY ("id"),
        CONSTRAINT "uq_server_errors_once" UNIQUE ("fingerprint", "lab_id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "ix_server_errors_open" ON "server_errors" ("last_at" DESC)
        WHERE "resolved_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "server_errors"`);
    await queryRunner.query(`DROP TABLE "request_counts"`);
  }
}
