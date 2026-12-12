import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * External laboratory management, backend foundation
 * (docs/PHASES.md Phase 19, docs/DATABASE.md §16.2, §28.3, §28.4).
 *
 * The first thing in this system that records work this laboratory did not
 * do. Six decisions here are what the rest of the module rests on.
 *
 * 1. **A referral is attached to an ordered test; it is not a second kind
 *    of order.** `order_item_id` is the key, which is the same unit result
 *    entry and verification use. An order with five tests can have one sent
 *    out and four run here, and nothing about `orders`, `order_items`,
 *    `samples` or any of the three result tables changes to allow it. In
 *    particular there is **no new `order_items.status` value**: an
 *    outsourced line is `IN_PROGRESS` like any other being worked, because
 *    `settleWork`, `recalculateTotals`, the worklist's `NOT_DONE` and a
 *    CHECK constraint all read that column and a second value would make
 *    two records claim to say whether the line is finished.
 *
 * 2. **An external result is an ordinary result.** There is no
 *    `external_results` table in this migration and there will not be one.
 *    A hormone assay measured elsewhere is still a quantitative value
 *    against this laboratory's own parameters, so it goes into `results`,
 *    `micro_results` or `narrative_results` through the existing entry
 *    services and moves through `ResultLifecycleService` untouched. That is
 *    what makes "an external result passes through internal verification
 *    before release" true of the code rather than a rule somebody enforces.
 *
 * 3. **The specimen is the one already drawn.** `sample_id` references
 *    `samples`, and `(sample_id, order_item_id)` references `sample_items`
 *    — the same composite key `results` uses, so the database refuses a
 *    referral whose specimen never carried its test. No duplicate specimen
 *    record is created for a dispatch. There is no aliquot model in this
 *    schema (and adding one is a larger decision than this module), so a
 *    portion split off for dispatch is not separately tracked.
 *
 * 4. **Referral status is logistics only.** The brief proposed a lifecycle
 *    ending "under internal verification → verified", and both already
 *    exist as `RESULT_STATUSES`, owned by one service. Copying them here
 *    would put two answers in the database to "is this finding signed", and
 *    the one a report reads would not be the one a referral screen shows.
 *    All nine values are in the CHECK from the start even though Stage 2
 *    cannot reach four of them, for the reason `results` carried five from
 *    the start: a CHECK widened later is a migration over live rows.
 *
 * 5. **Money here is a payable and never touches the patient's invoice.**
 *    `quoted_cost` is snapshotted from the mapping, `actual_cost` is what
 *    arrived, and `patient_charge` is a snapshot of `order_items.net_amount`
 *    kept for margin reporting that nothing bills from. No trigger, no
 *    generated column and no statement in this module writes to `invoices`,
 *    `payments` or `order_items`.
 *
 * 6. **The permission codes are inserted and granted to nobody.** The
 *    precedent is the `report:deliver` migration: codes are platform
 *    definitions, role grants are tenant data, and a migration that handed
 *    ten new codes to every existing role would widen access in every
 *    laboratory on the strength of a deployment. An administrator assigns
 *    them. `DEFAULT_ROLES` carries them for tenants created afterwards.
 */
export class ExternalLaboratories1759766400000 implements MigrationInterface {
  name = "ExternalLaboratories1759766400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ------------------------------------------------------------ permissions
    //
    // Ten codes. Two that might be expected are deliberately absent: there
    // is no `external_result:enter` and no `external_result:verify`, because
    // an externally performed test produces an ordinary result signed under
    // `result:verify`, and a second verification code would be a second
    // answer to who may sign a finding.
    await queryRunner.query(`
      INSERT INTO "permissions" ("code", "description")
      VALUES
        ('externallab:read',   'View external laboratories and their test mappings'),
        ('externallab:manage', 'Create, change and retire external laboratories and their test mappings'),
        ('referral:read',      'View external referrals'),
        ('referral:create',    'Refer a test to an external laboratory'),
        ('referral:update',    'Update a referral and record follow-up'),
        ('referral:dispatch',  'Dispatch specimens to an external laboratory'),
        ('referral:receive',   'Record results received from an external laboratory'),
        ('referral:cancel',    'Cancel an external referral'),
        ('externalcost:read',  'View external laboratory costs'),
        ('externalcost:manage','Record external laboratory costs and settlement')
      ON CONFLICT ("code") DO NOTHING
    `);

    // -------------------------------------------------- external_laboratories
    await queryRunner.query(`
      CREATE TABLE "external_laboratories" (
        "id"                        uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"                 uuid        NOT NULL,
        "name"                      varchar(200) NOT NULL,
        "code"                      varchar(50)  NOT NULL,
        "contact_person"            varchar(160),
        "phone"                     varchar(30),
        "email"                     varchar(255),
        "address"                   text,
        "city"                      varchar(120),
        "state"                     varchar(120),
        "postal_code"               varchar(20),
        "registration_number"       varchar(100),
        "accreditation"             varchar(200),
        -- A date, not a timestamp: an accreditation lapses on a calendar day
        -- in the issuing body's reckoning, and an instant would make one
        -- certificate expire on different days in two branches.
        "accreditation_valid_until" date,
        "escalation_contact"        varchar(160),
        "escalation_phone"          varchar(30),
        "escalation_email"          varchar(255),
        -- Minutes, matching tests.turnaround_time exactly so the overdue
        -- predicate and the worklist's breach predicate speak one unit.
        "default_turnaround_minutes" integer,
        "report_method"             varchar(20),
        "all_branches"              boolean     NOT NULL DEFAULT true,
        "notes"                     text,
        "status"                    varchar(20) NOT NULL DEFAULT 'ACTIVE',
        "version"                   integer     NOT NULL DEFAULT 1,
        "created_at"                timestamptz NOT NULL DEFAULT now(),
        "updated_at"                timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_external_laboratories" PRIMARY KEY ("id"),
        CONSTRAINT "ck_external_laboratories_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        -- How *they* return a report to us. Deliberately not
        -- DELIVERY_CHANNELS, which is how we deliver to a patient.
        CONSTRAINT "ck_external_laboratories_report_method" CHECK (
          "report_method" IS NULL
          OR "report_method" IN ('PORTAL', 'EMAIL', 'COURIER', 'HAND_DELIVERY', 'OTHER')
        ),
        CONSTRAINT "ck_external_laboratories_name" CHECK (length(btrim("name")) > 0),
        CONSTRAINT "ck_external_laboratories_code" CHECK (length(btrim("code")) > 0),
        -- A promised turnaround of zero or less is not a promise.
        CONSTRAINT "ck_external_laboratories_turnaround" CHECK (
          "default_turnaround_minutes" IS NULL OR "default_turnaround_minutes" > 0
        ),
        CONSTRAINT "ck_external_laboratories_version_positive" CHECK ("version" >= 1),
        CONSTRAINT "fk_external_laboratories_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        -- So children can key composite onto (id, tenant_id), which is what
        -- stops a cross-tenant reference at the database (§40).
        CONSTRAINT "uq_external_laboratories_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_external_laboratories_tenant_code"
        ON "external_laboratories" ("tenant_id", "code")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_laboratories_tenant" ON "external_laboratories" ("tenant_id")
    `);

    // -------------------------------------------- external_laboratory_branches
    //
    // Only consulted when all_branches is false. A boolean plus explicit
    // rows, rather than "no rows means everywhere": an absence that means
    // "everywhere" cannot be told from one that means "nowhere configured
    // yet", and the permissive reading is how a withdrawn arrangement
    // quietly stays available — the same lesson branches.status taught.
    await queryRunner.query(`
      CREATE TABLE "external_laboratory_branches" (
        "id"                     uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"              uuid        NOT NULL,
        "external_laboratory_id" uuid        NOT NULL,
        "branch_id"              uuid        NOT NULL,
        "created_at"             timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_external_laboratory_branches" PRIMARY KEY ("id"),
        CONSTRAINT "fk_external_laboratory_branches_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_laboratory_branches_lab"
          FOREIGN KEY ("external_laboratory_id", "tenant_id")
          REFERENCES "external_laboratories" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_external_laboratory_branches_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_external_laboratory_branches_pair"
        ON "external_laboratory_branches" ("external_laboratory_id", "branch_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_laboratory_branches_tenant"
        ON "external_laboratory_branches" ("tenant_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_laboratory_branches_branch"
        ON "external_laboratory_branches" ("tenant_id", "branch_id")
    `);

    // -------------------------------------------------- external_test_mappings
    await queryRunner.query(`
      CREATE TABLE "external_test_mappings" (
        "id"                     uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"              uuid         NOT NULL,
        "external_laboratory_id" uuid         NOT NULL,
        "test_id"                uuid         NOT NULL,
        "external_test_name"     varchar(200) NOT NULL,
        "external_test_code"     varchar(60),
        "external_description"   text,
        "cost"                   numeric(12,2) NOT NULL DEFAULT 0,
        "turnaround_minutes"     integer,
        -- What *they* ask for. Nothing plans a specimen from these: the
        -- order plans from the internal test, through planForOrder, which
        -- stays the only thing that decides which tubes are needed.
        "sample_type_id"         uuid,
        "container_id"           uuid,
        "minimum_volume_ml"      numeric(14,4),
        "handling_instructions"  text,
        "is_preferred"           boolean      NOT NULL DEFAULT false,
        "status"                 varchar(20)  NOT NULL DEFAULT 'ACTIVE',
        "version"                integer      NOT NULL DEFAULT 1,
        "created_at"             timestamptz  NOT NULL DEFAULT now(),
        "updated_at"             timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_external_test_mappings" PRIMARY KEY ("id"),
        CONSTRAINT "ck_external_test_mappings_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "ck_external_test_mappings_name" CHECK (
          length(btrim("external_test_name")) > 0
        ),
        -- Money is never negative, and a cost of zero is a legitimate
        -- statement (a reciprocal arrangement), so this is >= not >.
        CONSTRAINT "ck_external_test_mappings_cost" CHECK ("cost" >= 0),
        CONSTRAINT "ck_external_test_mappings_turnaround" CHECK (
          "turnaround_minutes" IS NULL OR "turnaround_minutes" > 0
        ),
        CONSTRAINT "ck_external_test_mappings_volume" CHECK (
          "minimum_volume_ml" IS NULL OR "minimum_volume_ml" > 0
        ),
        CONSTRAINT "ck_external_test_mappings_version_positive" CHECK ("version" >= 1),
        CONSTRAINT "fk_external_test_mappings_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_test_mappings_lab"
          FOREIGN KEY ("external_laboratory_id", "tenant_id")
          REFERENCES "external_laboratories" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_test_mappings_test" FOREIGN KEY ("test_id", "tenant_id")
          REFERENCES "tests" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_test_mappings_sample_type"
          FOREIGN KEY ("sample_type_id", "tenant_id")
          REFERENCES "sample_types" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_test_mappings_container" FOREIGN KEY ("container_id", "tenant_id")
          REFERENCES "containers" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "uq_external_test_mappings_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // One arrangement per laboratory per internal test. Several
    // laboratories may map the same test — that is the point of the module.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_external_test_mappings_lab_test"
        ON "external_test_mappings" ("tenant_id", "external_laboratory_id", "test_id")
    `);
    // At most one preferred *active* mapping per internal test. It
    // pre-selects in the referral drawer and routes nothing: the brief is
    // explicit that no test is sent out without somebody deciding to.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_external_test_mappings_preferred"
        ON "external_test_mappings" ("tenant_id", "test_id")
        WHERE "is_preferred" AND "status" = 'ACTIVE'
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_test_mappings_tenant" ON "external_test_mappings" ("tenant_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_test_mappings_test"
        ON "external_test_mappings" ("tenant_id", "test_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_test_mappings_lab"
        ON "external_test_mappings" ("tenant_id", "external_laboratory_id")
    `);

    // ------------------------------------------------------ external_referrals
    await queryRunner.query(`
      CREATE TABLE "external_referrals" (
        "id"                       uuid         NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"                uuid         NOT NULL,
        "branch_id"                uuid         NOT NULL,
        "referral_number"          varchar(50)  NOT NULL,
        "order_id"                 uuid         NOT NULL,
        "order_item_id"            uuid         NOT NULL,
        "patient_id"               uuid         NOT NULL,
        "visit_id"                 uuid         NOT NULL,
        "external_laboratory_id"   uuid         NOT NULL,
        "external_test_mapping_id" uuid,
        "sample_id"                uuid,
        "external_test_name"       varchar(200) NOT NULL,
        "external_test_code"       varchar(60),
        "turnaround_minutes"       integer,
        "status"                   varchar(25)  NOT NULL DEFAULT 'DRAFT',
        "requested_at"             timestamptz  NOT NULL DEFAULT now(),
        "requested_by"             uuid,
        "expected_result_at"       timestamptz,
        "external_reference_number" varchar(100),
        "dispatched_at"            timestamptz,
        "acknowledged_at"          timestamptz,
        "result_received_at"       timestamptz,
        "result_received_by"       uuid,
        "rejection_reason"         text,
        "notes"                    text,
        "quoted_cost"              numeric(12,2) NOT NULL DEFAULT 0,
        "actual_cost"              numeric(12,2),
        "patient_charge"           numeric(12,2),
        "cost_status"              varchar(20)  NOT NULL DEFAULT 'PENDING',
        "external_invoice_number"  varchar(100),
        "cost_settled_at"          timestamptz,
        "cost_notes"               text,
        "version"                  integer      NOT NULL DEFAULT 1,
        "created_at"               timestamptz  NOT NULL DEFAULT now(),
        "updated_at"               timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_external_referrals" PRIMARY KEY ("id"),
        -- All nine from the start. Stage 2 cannot reach four of them, and a
        -- CHECK widened later is a migration over live referrals.
        CONSTRAINT "ck_external_referrals_status" CHECK ("status" IN (
          'DRAFT', 'AWAITING_DISPATCH', 'DISPATCHED', 'ACKNOWLEDGED', 'PROCESSING',
          'RESULT_RECEIVED', 'COMPLETED', 'REJECTED', 'CANCELLED'
        )),
        CONSTRAINT "ck_external_referrals_cost_status" CHECK ("cost_status" IN (
          'PENDING', 'PAYABLE', 'PAID', 'DISPUTED'
        )),
        -- Each lifecycle timestamp is tied to having reached its stage, the
        -- same way samples tie collected_at and received_at to a status.
        -- Written as implications rather than equalities because these
        -- states are cumulative: a referral that has had its result
        -- recorded was also dispatched.
        CONSTRAINT "ck_external_referrals_dispatched_stamp" CHECK (
          "status" NOT IN ('DISPATCHED', 'ACKNOWLEDGED', 'PROCESSING', 'RESULT_RECEIVED',
                           'COMPLETED')
          OR "dispatched_at" IS NOT NULL
        ),
        CONSTRAINT "ck_external_referrals_acknowledged_stamp" CHECK (
          "status" NOT IN ('ACKNOWLEDGED', 'PROCESSING') OR "acknowledged_at" IS NOT NULL
        ),
        CONSTRAINT "ck_external_referrals_received_pair" CHECK (
          ("result_received_at" IS NULL) = ("result_received_by" IS NULL)
        ),
        CONSTRAINT "ck_external_referrals_received_stamp" CHECK (
          "status" NOT IN ('RESULT_RECEIVED', 'COMPLETED') OR "result_received_at" IS NOT NULL
        ),
        -- A rejection with no reason is a dead end for whoever has to decide
        -- whether to redraw and send again. Same rule as a rejected sample.
        CONSTRAINT "ck_external_referrals_rejection_reason" CHECK (
          "status" <> 'REJECTED' OR length(btrim(COALESCE("rejection_reason", ''))) > 0
        ),
        -- A laboratory cannot send what it does not hold. Everything from
        -- AWAITING_DISPATCH onwards names a specimen -- which is also what
        -- keeps ResultLifecycleService.assertVerifiable satisfied without a
        -- single change to it: the tube was received before it went out, so
        -- samples.received_at is set, and a rejection by the external
        -- laboratory afterwards does not clear it.
        --
        -- DRAFT is the one state with no specimen, and CANCELLED may be
        -- reached from it. A test configured as needing no specimen is
        -- handled in the service, which refuses to raise a referral for one
        -- rather than storing a referral this constraint would reject.
        CONSTRAINT "ck_external_referrals_specimen" CHECK (
          "status" IN ('DRAFT', 'CANCELLED') OR "sample_id" IS NOT NULL
        ),
        CONSTRAINT "ck_external_referrals_turnaround" CHECK (
          "turnaround_minutes" IS NULL OR "turnaround_minutes" > 0
        ),
        -- An expected date exists only where a turnaround was promised. A
        -- referral to a laboratory that promised none is honestly not
        -- overdue, rather than overdue against a number nobody agreed.
        CONSTRAINT "ck_external_referrals_expected" CHECK (
          ("expected_result_at" IS NULL) = ("turnaround_minutes" IS NULL)
        ),
        CONSTRAINT "ck_external_referrals_quoted_cost" CHECK ("quoted_cost" >= 0),
        CONSTRAINT "ck_external_referrals_actual_cost" CHECK (
          "actual_cost" IS NULL OR "actual_cost" >= 0
        ),
        CONSTRAINT "ck_external_referrals_patient_charge" CHECK (
          "patient_charge" IS NULL OR "patient_charge" >= 0
        ),
        -- Settled means paid. A date on an unpaid bill is a figure somebody
        -- would reconcile against and be wrong.
        CONSTRAINT "ck_external_referrals_settled" CHECK (
          "cost_settled_at" IS NULL OR "cost_status" = 'PAID'
        ),
        CONSTRAINT "ck_external_referrals_version_positive" CHECK ("version" >= 1),
        CONSTRAINT "fk_external_referrals_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_referrals_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_referrals_order" FOREIGN KEY ("order_id", "tenant_id")
          REFERENCES "orders" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_referrals_order_item" FOREIGN KEY ("order_item_id", "tenant_id")
          REFERENCES "order_items" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_referrals_patient" FOREIGN KEY ("patient_id", "tenant_id")
          REFERENCES "patients" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_referrals_visit" FOREIGN KEY ("visit_id", "tenant_id")
          REFERENCES "visits" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_referrals_lab" FOREIGN KEY ("external_laboratory_id", "tenant_id")
          REFERENCES "external_laboratories" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_referrals_mapping"
          FOREIGN KEY ("external_test_mapping_id", "tenant_id")
          REFERENCES "external_test_mappings" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_referrals_sample" FOREIGN KEY ("sample_id", "tenant_id")
          REFERENCES "samples" ("id", "tenant_id") ON DELETE RESTRICT,
        -- The specimen being sent must be one that actually carried this
        -- test. sample_items is the explicit sample-to-test link and the
        -- database is where that agreement belongs -- exactly as it is for a
        -- result (fk_results_sample_item). A null sample_id skips the check
        -- (MATCH SIMPLE), which is correct while the referral is a draft.
        CONSTRAINT "fk_external_referrals_sample_item"
          FOREIGN KEY ("sample_id", "order_item_id")
          REFERENCES "sample_items" ("sample_id", "order_item_id") ON DELETE RESTRICT,
        -- Users are a global identity, so these keys are single-column by
        -- nature rather than by omission (docs/MULTI_TENANCY.md §13).
        CONSTRAINT "fk_external_referrals_requested_by" FOREIGN KEY ("requested_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_referrals_result_received_by" FOREIGN KEY ("result_received_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_external_referrals_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_external_referrals_tenant_number"
        ON "external_referrals" ("tenant_id", "referral_number")
    `);
    // At most one **live** referral per ordered test. This is duplicate
    // submission prevented by the database rather than by a service
    // remembering to check -- and it is expressible here, unlike the
    // equivalent rule for samples, because the predicate reads only this
    // table's own status rather than another table's.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_external_referrals_live_order_item"
        ON "external_referrals" ("order_item_id")
        WHERE "status" NOT IN ('REJECTED', 'CANCELLED')
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_referrals_tenant" ON "external_referrals" ("tenant_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_referrals_order" ON "external_referrals" ("tenant_id", "order_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_referrals_order_item"
        ON "external_referrals" ("tenant_id", "order_item_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_referrals_lab"
        ON "external_referrals" ("tenant_id", "external_laboratory_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_referrals_patient"
        ON "external_referrals" ("tenant_id", "patient_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_referrals_branch_status"
        ON "external_referrals" ("tenant_id", "branch_id", "status")
    `);
    // What the overdue queue reads, in the order it reads it. Partial,
    // because a referral whose result is in is dead weight in this index --
    // and `expected_result_at IS NOT NULL` keeps out the referrals nobody
    // promised a date for, which are precisely the ones that can never be
    // overdue.
    await queryRunner.query(`
      CREATE INDEX "ix_external_referrals_due"
        ON "external_referrals" ("tenant_id", "expected_result_at")
        WHERE "expected_result_at" IS NOT NULL
          AND "status" IN ('AWAITING_DISPATCH', 'DISPATCHED', 'ACKNOWLEDGED', 'PROCESSING')
    `);

    // ----------------------------------------------- external_referral_events
    //
    // Append-only, modelled on sample_events: no updated_at for an edit to
    // be written into, and nothing updates or deletes a row. Three of its
    // event types change no status -- FOLLOW_UP, DELAY_NOTED, COST_UPDATED --
    // and they are why this is a table rather than a status column alone.
    await queryRunner.query(`
      CREATE TABLE "external_referral_events" (
        "id"           uuid        NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"    uuid        NOT NULL,
        "referral_id"  uuid        NOT NULL,
        "event_type"   varchar(30) NOT NULL,
        "event_time"   timestamptz NOT NULL,
        "performed_by" uuid,
        "notes"        text,
        "created_at"   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_external_referral_events" PRIMARY KEY ("id"),
        CONSTRAINT "ck_external_referral_events_type" CHECK ("event_type" IN (
          'CREATED', 'DISPATCHED', 'ACKNOWLEDGED', 'PROCESSING', 'RESULT_RECEIVED',
          'COMPLETED', 'REJECTED', 'CANCELLED', 'FOLLOW_UP', 'DELAY_NOTED', 'COST_UPDATED'
        )),
        CONSTRAINT "fk_external_referral_events_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_external_referral_events_referral"
          FOREIGN KEY ("referral_id", "tenant_id")
          REFERENCES "external_referrals" ("id", "tenant_id") ON DELETE CASCADE,
        CONSTRAINT "fk_external_referral_events_performed_by" FOREIGN KEY ("performed_by")
          REFERENCES "users" ("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_referral_events_referral"
        ON "external_referral_events" ("referral_id", "event_time")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_external_referral_events_tenant"
        ON "external_referral_events" ("tenant_id")
    `);
  }

  /** Reverse order, so every dependant is gone before what it depends on. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "external_referral_events"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "external_referrals"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "external_test_mappings"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "external_laboratory_branches"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "external_laboratories"`);

    // The codes go too. They are platform definitions, so a reverted
    // migration should leave the catalogue as it found it -- and no role
    // grant references them, because this migration granted none.
    await queryRunner.query(`
      DELETE FROM "permissions" WHERE "code" IN (
        'externallab:read', 'externallab:manage',
        'referral:read', 'referral:create', 'referral:update',
        'referral:dispatch', 'referral:receive', 'referral:cancel',
        'externalcost:read', 'externalcost:manage'
      )
    `);
  }
}
