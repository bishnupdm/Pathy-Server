export class Sessions1758384000000 {
    name = "Sessions1758384000000";
    async up(queryRunner) {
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
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_sessions_token_hash" ON "sessions" ("token_hash")`);
        await queryRunner.query(`CREATE INDEX "ix_sessions_user" ON "sessions" ("user_id")`);
        await queryRunner.query(`CREATE INDEX "ix_sessions_expires_at" ON "sessions" ("expires_at")`);
        await queryRunner.query(`
      CREATE INDEX "ix_sessions_user_active"
        ON "sessions" ("user_id") WHERE "revoked_at" IS NULL
    `);
    }
    async down(queryRunner) {
        await queryRunner.query(`DROP TABLE IF EXISTS "sessions"`);
    }
}
//# sourceMappingURL=1758384000000-Sessions.js.map