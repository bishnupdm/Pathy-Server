import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * `sessions` — refresh-token lifetimes (docs/PHASES.md §9).
 *
 * This table is what keeps the server authoritative over a session
 * (docs/PRD.md §15). Access tokens are stateless and cannot be withdrawn;
 * revoking a row here ends the session, which is how an administrator removes
 * access without waiting out a token (docs/MULTI_TENANCY.md §19).
 *
 * Only the SHA-256 digest of each token is stored, so a leaked backup yields
 * no usable credentials.
 */
export class Sessions1758384000000 implements MigrationInterface {
  name = "Sessions1758384000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "sessions" (
        "id"             uuid        NOT NULL DEFAULT gen_random_uuid(),
        "user_id"        uuid        NOT NULL,
        "token_hash"     varchar(64) NOT NULL,
        "expires_at"     timestamptz NOT NULL,
        "revoked_at"     timestamptz,
        "replaced_by_id" uuid,
        "user_agent"     varchar(400),
        "ip_address"     varchar(45),
        "created_at"     timestamptz NOT NULL DEFAULT now(),
        "updated_at"     timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_sessions" PRIMARY KEY ("id"),
        -- Deleting a user ends their sessions; an orphaned session row would
        -- be a credential with no owner.
        CONSTRAINT "fk_sessions_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE,
        -- Rotation chain. SET NULL rather than CASCADE: purging an old row
        -- must not delete the session that replaced it.
        CONSTRAINT "fk_sessions_replaced_by" FOREIGN KEY ("replaced_by_id")
          REFERENCES "sessions" ("id") ON DELETE SET NULL,
        CONSTRAINT "ck_sessions_revoked_after_created"
          CHECK ("revoked_at" IS NULL OR "revoked_at" >= "created_at")
      )
    `);

    // The lookup on every refresh, and the guarantee that one token maps to
    // at most one session.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_sessions_token_hash" ON "sessions" ("token_hash")`,
    );
    await queryRunner.query(`CREATE INDEX "ix_sessions_user" ON "sessions" ("user_id")`);
    // Supports purging expired rows.
    await queryRunner.query(`CREATE INDEX "ix_sessions_expires_at" ON "sessions" ("expires_at")`);
    // Revoking every live session for a user is a security action that must
    // stay fast even on a large table.
    await queryRunner.query(`
      CREATE INDEX "ix_sessions_user_active"
        ON "sessions" ("user_id") WHERE "revoked_at" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "sessions"`);
  }
}
