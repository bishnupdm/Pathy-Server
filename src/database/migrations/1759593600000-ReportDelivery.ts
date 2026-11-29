import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Report delivery (docs/PHASES.md Phase 12.3, docs/DATABASE.md §28.1,
 * §28.2, §17.1).
 *
 * Nothing in this system reached the patient before this migration. Five
 * decisions here are what the phase's requirements rest on.
 *
 * 1. **`report_deliveries` is also the queue.** Delivery is the first work
 *    here that is not request-scoped, and the phase says it needs one. This
 *    table is it: a worker claims rows with `FOR UPDATE SKIP LOCKED`, and
 *    `next_attempt_at` is the backoff. No Redis and no second datastore —
 *    the architecture is PostgreSQL only, and a job table that is already
 *    the record of what was sent cannot drift from it. "A failed send must
 *    be visible and retryable" is then a row anyone can read and a button.
 *
 * 2. **Delivery is keyed on the report *version*.** `report_version_id`,
 *    not `report_id` alone — "amending a report must not count as delivered
 *    because the original was", and a key on the version is what makes that
 *    structurally true rather than a rule somebody remembers.
 *
 * 3. **A link token is stored as a digest**, exactly as a refresh token is
 *    (`sessions.token_hash`). The token goes to the patient once, in a
 *    message; a database backup yields nothing usable. `token_expires_at`
 *    is NOT NULL wherever a token exists, because a medical record behind a
 *    link that never expires is a medical record published.
 *
 * 4. **Every access is logged**, in `report_link_accesses` — including the
 *    refused ones, which are the accesses worth logging most: a run of them
 *    is what a leaked link looks like. The log is also what the rate limit
 *    counts, so there is one record of what happened rather than a counter
 *    that can disagree with it.
 *
 * 5. **Consent is per patient per channel.** One row holds the current
 *    answer; who changed it and when is Phase 16's audit log, not a second
 *    history table here.
 */
export class ReportDelivery1759593600000 implements MigrationInterface {
  name = "ReportDelivery1759593600000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // -------------------------------------------------- report:deliver
    //
    // A new code rather than reusing `report:release`. Releasing authorises
    // a document to leave the building; delivering is handing it over, and
    // a receptionist at the counter is not the person who verified it.
    // Codes are contract and are added, never renamed — so this is its own
    // migration rather than an edit to the seed (docs/DATABASE.md §6).
    await queryRunner.query(`
      INSERT INTO "permissions" ("code", "description")
      VALUES ('report:deliver', 'Send released reports to patients')
      ON CONFLICT ("code") DO NOTHING
    `);

    // -------------------------------------- patient_delivery_consents
    await queryRunner.query(`
      CREATE TABLE "patient_delivery_consents" (
        "id"          uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"   uuid          NOT NULL,
        "patient_id"  uuid          NOT NULL,
        "channel"     varchar(20)   NOT NULL,
        "granted"     boolean       NOT NULL,
        "recorded_by" uuid,
        "created_at"  timestamptz   NOT NULL DEFAULT now(),
        "updated_at"  timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_patient_delivery_consents" PRIMARY KEY ("id"),
        CONSTRAINT "ck_patient_delivery_consents_channel" CHECK ("channel" IN (
          'COUNTER', 'EMAIL', 'WHATSAPP'
        )),
        CONSTRAINT "fk_patient_delivery_consents_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_patient_delivery_consents_patient" FOREIGN KEY ("patient_id", "tenant_id")
          REFERENCES "patients" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_patient_delivery_consents_recorded_by" FOREIGN KEY ("recorded_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT
      )
    `);
    // One current answer per patient per channel. Consent is a state, not a
    // log — who changed it and when is the audit trail's question.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_patient_delivery_consents_patient_channel"
        ON "patient_delivery_consents" ("patient_id", "channel")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_patient_delivery_consents_tenant"
        ON "patient_delivery_consents" ("tenant_id")
    `);

    // ------------------------------------------------- report_deliveries
    await queryRunner.query(`
      CREATE TABLE "report_deliveries" (
        "id"                uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"         uuid          NOT NULL,
        "branch_id"         uuid          NOT NULL,
        "report_id"         uuid          NOT NULL,
        "report_version_id" uuid          NOT NULL,
        "channel"           varchar(20)   NOT NULL,
        "destination"       varchar(255),
        "status"            varchar(20)   NOT NULL DEFAULT 'PENDING',
        "attempts"          integer       NOT NULL DEFAULT 0,
        "next_attempt_at"   timestamptz   NOT NULL DEFAULT now(),
        "sent_at"           timestamptz,
        "failure_reason"    text,
        "token_hash"        varchar(64),
        "token_expires_at"  timestamptz,
        "requested_by"      uuid,
        "created_at"        timestamptz   NOT NULL DEFAULT now(),
        "updated_at"        timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_report_deliveries" PRIMARY KEY ("id"),
        CONSTRAINT "ck_report_deliveries_channel" CHECK ("channel" IN (
          'COUNTER', 'EMAIL', 'WHATSAPP'
        )),
        CONSTRAINT "ck_report_deliveries_status" CHECK ("status" IN (
          'PENDING', 'SENDING', 'SENT', 'FAILED', 'CANCELLED'
        )),
        CONSTRAINT "ck_report_deliveries_attempts" CHECK ("attempts" >= 0),
        -- One answer to "did this go".
        CONSTRAINT "ck_report_deliveries_sent_matches_status" CHECK (
          ("status" = 'SENT') = ("sent_at" IS NOT NULL)
        ),
        -- A channel that reaches somebody has to say where it reached them,
        -- and the counter reaches nobody: the patient is standing there.
        CONSTRAINT "ck_report_deliveries_destination" CHECK (
          ("channel" = 'COUNTER' AND "destination" IS NULL)
          OR ("channel" <> 'COUNTER' AND length(btrim(COALESCE("destination", ''))) > 0)
        ),
        -- A link that never expires is a medical record published.
        CONSTRAINT "ck_report_deliveries_token_pair" CHECK (
          ("token_hash" IS NULL) = ("token_expires_at" IS NULL)
        ),
        -- Only a link channel carries one. The counter hands over paper and
        -- email attaches the document itself.
        CONSTRAINT "ck_report_deliveries_token_channel" CHECK (
          "token_hash" IS NULL OR "channel" = 'WHATSAPP'
        ),
        CONSTRAINT "fk_report_deliveries_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_report_deliveries_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_report_deliveries_report" FOREIGN KEY ("report_id", "tenant_id")
          REFERENCES "reports" ("id", "tenant_id") ON DELETE RESTRICT,
        -- Keyed on the version, not the report: amending must not count as
        -- delivered because the original was.
        CONSTRAINT "fk_report_deliveries_version" FOREIGN KEY ("report_version_id", "tenant_id")
          REFERENCES "report_versions" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_report_deliveries_requested_by" FOREIGN KEY ("requested_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_report_deliveries_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // A token identifies one delivery, globally — it arrives with no tenant
    // context, because the patient holding it has no session.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_report_deliveries_token_hash"
        ON "report_deliveries" ("token_hash") WHERE "token_hash" IS NOT NULL
    `);
    // What the worker claims, in the order it claims it. Partial, because
    // everything already sent is dead weight in the queue's index.
    await queryRunner.query(`
      CREATE INDEX "ix_report_deliveries_due"
        ON "report_deliveries" ("next_attempt_at")
        WHERE "status" = 'PENDING'
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_report_deliveries_tenant" ON "report_deliveries" ("tenant_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_report_deliveries_branch_status"
        ON "report_deliveries" ("tenant_id", "branch_id", "status", "created_at" DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_report_deliveries_report" ON "report_deliveries" ("tenant_id", "report_id")
    `);

    // ---------------------------------------------- report_link_accesses
    await queryRunner.query(`
      CREATE TABLE "report_link_accesses" (
        "id"                  uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"           uuid          NOT NULL,
        "report_delivery_id"  uuid          NOT NULL,
        "outcome"             varchar(20)   NOT NULL,
        "ip_address"          varchar(64),
        "user_agent"          varchar(400),
        "accessed_at"         timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_report_link_accesses" PRIMARY KEY ("id"),
        CONSTRAINT "ck_report_link_accesses_outcome" CHECK ("outcome" IN (
          'SERVED', 'EXPIRED', 'RATE_LIMITED', 'REVOKED'
        )),
        CONSTRAINT "fk_report_link_accesses_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_report_link_accesses_delivery"
          FOREIGN KEY ("report_delivery_id", "tenant_id")
          REFERENCES "report_deliveries" ("id", "tenant_id") ON DELETE RESTRICT
      )
    `);
    // The rate limit counts this index. Append-only: no `updated_at`, for
    // the same reason `sample_events` has none.
    await queryRunner.query(`
      CREATE INDEX "ix_report_link_accesses_delivery"
        ON "report_link_accesses" ("report_delivery_id", "accessed_at" DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_report_link_accesses_tenant" ON "report_link_accesses" ("tenant_id")
    `);
  }

  /** Reverse order, so every dependant is gone before what it depends on. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "report_link_accesses"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "report_deliveries"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "patient_delivery_consents"`);

    // Fails if a tenant has granted it to a role, which is the correct
    // outcome: silently deleting grants would quietly change who can do
    // what (the same reasoning the seed migration's `down` gives).
    await queryRunner.query(`DELETE FROM "permissions" WHERE "code" = 'report:deliver'`);
  }
}
