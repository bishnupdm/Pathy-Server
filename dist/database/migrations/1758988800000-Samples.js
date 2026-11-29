export class Samples1758988800000 {
    name = "Samples1758988800000";
    async up(queryRunner) {
        await queryRunner.query(`
      CREATE TABLE "samples" (
        "id"                 uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"          uuid        NOT NULL,
        "branch_id"          uuid        NOT NULL,
        "order_id"           uuid        NOT NULL,
        "sample_type_id"     uuid        NOT NULL,
        "container_id"       uuid,
        "barcode"            varchar(50) NOT NULL,
        "status"             varchar(20) NOT NULL DEFAULT 'PENDING',
        "collected_at"       timestamptz,
        "received_at"        timestamptz,
        "rejected_at"        timestamptz,
        "rejection_reason"   text,
        "replaces_sample_id" uuid,
        "created_by"         uuid,
        "created_at"         timestamptz NOT NULL DEFAULT now(),
        "updated_at"         timestamptz NOT NULL DEFAULT now(),
        "version"            integer     NOT NULL DEFAULT 1,
        CONSTRAINT "pk_samples" PRIMARY KEY ("id"),
        CONSTRAINT "ck_samples_status"
          CHECK ("status" IN ('PENDING', 'COLLECTED', 'RECEIVED', 'REJECTED')),
        CONSTRAINT "ck_samples_version_positive" CHECK ("version" >= 1),
        -- The timestamps are what the status means, so the two cannot be
        -- allowed to disagree. A collected sample was collected; a received
        -- one was collected first; a rejected one names when and why.
        CONSTRAINT "ck_samples_collected_at" CHECK (
          ("status" = 'PENDING' AND "collected_at" IS NULL)
          OR ("status" <> 'PENDING' AND "collected_at" IS NOT NULL)
        ),
        CONSTRAINT "ck_samples_received_at" CHECK (
          "status" <> 'RECEIVED' OR "received_at" IS NOT NULL
        ),
        CONSTRAINT "ck_samples_rejected_at" CHECK (
          ("status" = 'REJECTED') = ("rejected_at" IS NOT NULL)
        ),
        -- The null test comes first: without it a NULL reason makes the
        -- whole expression NULL, and a CHECK passes on NULL rather than
        -- failing.
        CONSTRAINT "ck_samples_rejection_reason" CHECK (
          "status" <> 'REJECTED'
          OR ("rejection_reason" IS NOT NULL AND length(btrim("rejection_reason")) > 0)
        ),
        -- A sample cannot be drawn before the one it replaces was refused,
        -- and it cannot replace itself.
        CONSTRAINT "ck_samples_replaces_not_self" CHECK ("replaces_sample_id" <> "id"),
        CONSTRAINT "fk_samples_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_samples_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_samples_order" FOREIGN KEY ("order_id", "tenant_id")
          REFERENCES "orders" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_samples_sample_type" FOREIGN KEY ("sample_type_id", "tenant_id")
          REFERENCES "sample_types" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_samples_container" FOREIGN KEY ("container_id", "tenant_id")
          REFERENCES "containers" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_samples_replaces" FOREIGN KEY ("replaces_sample_id", "tenant_id")
          REFERENCES "samples" ("id", "tenant_id") ON DELETE RESTRICT,
        -- The user is a global identity, so this key is single-column by
        -- nature rather than by omission (docs/MULTI_TENANCY.md §13).
        CONSTRAINT "fk_samples_created_by" FOREIGN KEY ("created_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        -- Target for the composite foreign keys sample_items, sample_events
        -- and the self-reference above carry — and for results in Phase 11.
        CONSTRAINT "uq_samples_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
        await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_samples_tenant_barcode" ON "samples" ("tenant_id", "barcode")
    `);
        await queryRunner.query(`CREATE INDEX "ix_samples_tenant" ON "samples" ("tenant_id")`);
        await queryRunner.query(`CREATE INDEX "ix_samples_order" ON "samples" ("tenant_id", "order_id")`);
        await queryRunner.query(`
      CREATE INDEX "ix_samples_branch_status"
        ON "samples" ("tenant_id", "branch_id", "status", "created_at" DESC)
    `);
        await queryRunner.query(`
      CREATE TABLE "sample_items" (
        "id"            uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"     uuid        NOT NULL,
        "sample_id"     uuid        NOT NULL,
        "order_item_id" uuid        NOT NULL,
        "created_at"    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_sample_items" PRIMARY KEY ("id"),
        CONSTRAINT "fk_sample_items_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        -- Links die with their sample; the sample itself is never deleted.
        CONSTRAINT "fk_sample_items_sample" FOREIGN KEY ("sample_id", "tenant_id")
          REFERENCES "samples" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_sample_items_order_item" FOREIGN KEY ("order_item_id", "tenant_id")
          REFERENCES "order_items" ("id", "tenant_id") ON DELETE CASCADE
      )
    `);
        await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_sample_items_sample_order_item"
        ON "sample_items" ("sample_id", "order_item_id")
    `);
        await queryRunner.query(`CREATE INDEX "ix_sample_items_sample" ON "sample_items" ("sample_id")`);
        await queryRunner.query(`
      CREATE INDEX "ix_sample_items_order_item" ON "sample_items" ("tenant_id", "order_item_id")
    `);
        await queryRunner.query(`
      CREATE TABLE "sample_events" (
        "id"           uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"    uuid        NOT NULL,
        "sample_id"    uuid        NOT NULL,
        "event_type"   varchar(30) NOT NULL,
        "event_time"   timestamptz NOT NULL DEFAULT now(),
        "performed_by" uuid,
        "notes"        text,
        "created_at"   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_sample_events" PRIMARY KEY ("id"),
        CONSTRAINT "ck_sample_events_type"
          CHECK ("event_type" IN ('CREATED', 'COLLECTED', 'RECEIVED', 'REJECTED')),
        CONSTRAINT "fk_sample_events_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_sample_events_sample" FOREIGN KEY ("sample_id", "tenant_id")
          REFERENCES "samples" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_sample_events_performed_by" FOREIGN KEY ("performed_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT
      )
    `);
        await queryRunner.query(`
      CREATE INDEX "ix_sample_events_sample"
        ON "sample_events" ("sample_id", "event_time")
    `);
        await queryRunner.query(`CREATE INDEX "ix_sample_events_tenant" ON "sample_events" ("tenant_id")`);
    }
    async down(queryRunner) {
        for (const table of ["sample_events", "sample_items", "samples"]) {
            await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`);
        }
    }
}
//# sourceMappingURL=1758988800000-Samples.js.map