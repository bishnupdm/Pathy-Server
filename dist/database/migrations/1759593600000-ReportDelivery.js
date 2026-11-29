export class ReportDelivery1759593600000 {
    name = "ReportDelivery1759593600000";
    async up(queryRunner) {
        await queryRunner.query(`
      INSERT INTO "permissions" ("code", "description")
      VALUES ('report:deliver', 'Send released reports to patients')
      ON CONFLICT ("code") DO NOTHING
    `);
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
        await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_patient_delivery_consents_patient_channel"
        ON "patient_delivery_consents" ("patient_id", "channel")
    `);
        await queryRunner.query(`
      CREATE INDEX "ix_patient_delivery_consents_tenant"
        ON "patient_delivery_consents" ("tenant_id")
    `);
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
        await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_report_deliveries_token_hash"
        ON "report_deliveries" ("token_hash") WHERE "token_hash" IS NOT NULL
    `);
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
        await queryRunner.query(`
      CREATE INDEX "ix_report_link_accesses_delivery"
        ON "report_link_accesses" ("report_delivery_id", "accessed_at" DESC)
    `);
        await queryRunner.query(`
      CREATE INDEX "ix_report_link_accesses_tenant" ON "report_link_accesses" ("tenant_id")
    `);
    }
    async down(queryRunner) {
        await queryRunner.query(`DROP TABLE IF EXISTS "report_link_accesses"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "report_deliveries"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "patient_delivery_consents"`);
        await queryRunner.query(`DELETE FROM "permissions" WHERE "code" = 'report:deliver'`);
    }
}
//# sourceMappingURL=1759593600000-ReportDelivery.js.map