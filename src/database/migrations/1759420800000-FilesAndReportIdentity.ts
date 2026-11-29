import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Files, and the identity a branch prints on a report
 * (docs/PHASES.md Phase 12.1, docs/DATABASE.md §29, §5.1).
 *
 * Phase 12.1 is a prerequisite rather than a feature: it builds the two
 * things a report needs before there is anything to report. Nothing here
 * generates, numbers, releases or delivers a document — those are 12.2 and
 * 12.3.
 *
 * Four decisions worth reading before changing anything.
 *
 * 1. **`files.entity_type` / `entity_id` carry no foreign key**, which is
 *    the one place this schema departs from §40's composite-key rule — and
 *    §29 is what asks for it. A polymorphic pointer cannot be constrained:
 *    there is no single table to reference. So integrity runs the *other*
 *    way. `branches.letterhead_file_id` and
 *    `report_signatories.signature_file_id` each carry a real composite
 *    foreign key onto `files (id, tenant_id)`, which is what stops one
 *    laboratory's letterhead appearing on another's report. The columns on
 *    `files` are housekeeping: what this blob is and what it was attached
 *    to, for the day somebody has to explain a storage bucket.
 *
 * 2. **`storage_key` is unique, and never derived from client input.**
 *    `FilesService` builds it from ids the server minted. §23 of
 *    `docs/MULTI_TENANCY.md` is explicit that the path is not itself a
 *    security boundary — the tenant segment in it is for a human reading a
 *    bucket listing, and every read still checks ownership in the service.
 *
 * 3. **The branch's report identity lives on `branches`**, not in a 1:1
 *    table beside it. `branches` already carries the address, phone and
 *    email a letterhead prints; a second table holding four more fields
 *    would be a join for nothing and a second place to ask "who is this
 *    laboratory".
 *
 * 4. **Signatories are retired, never deleted.** A released report names
 *    the person who signed it, and Phase 12.2 resolves that attribution
 *    through this table — so a row that vanished would leave a released
 *    document unable to say who stood behind it. `ON DELETE RESTRICT`
 *    everywhere, and `status` is how a signatory leaves.
 */
export class FilesAndReportIdentity1759420800000 implements MigrationInterface {
  name = "FilesAndReportIdentity1759420800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ------------------------------------------------------------------ files
    await queryRunner.query(`
      CREATE TABLE "files" (
        "id"               uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"        uuid          NOT NULL,
        "entity_type"      varchar(40)   NOT NULL,
        "entity_id"        uuid          NOT NULL,
        "storage_provider" varchar(30)   NOT NULL,
        "storage_key"      text          NOT NULL,
        "mime_type"        varchar(120)  NOT NULL,
        "size"             bigint        NOT NULL,
        "checksum"         varchar(64)   NOT NULL,
        "created_at"       timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_files" PRIMARY KEY ("id"),
        -- 'REPORT' is unused until Phase 12.2. It is listed now because this
        -- table exists for it: a files table built for reports that cannot
        -- hold one would be a CHECK widened by a migration over live rows.
        CONSTRAINT "ck_files_entity_type" CHECK ("entity_type" IN (
          'BRANCH_LETTERHEAD', 'SIGNATORY_SIGNATURE', 'REPORT'
        )),
        CONSTRAINT "ck_files_size_positive" CHECK ("size" > 0),
        -- A checksum is the only way to say later that the bytes on disk are
        -- the bytes that were stored, so the column refuses anything that is
        -- not a SHA-256 digest rather than accepting a placeholder.
        CONSTRAINT "ck_files_checksum_sha256" CHECK ("checksum" ~ '^[0-9a-f]{64}$'),
        CONSTRAINT "ck_files_storage_key" CHECK (length(btrim("storage_key")) > 0),
        CONSTRAINT "fk_files_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        -- Target for the composite keys branches and report_signatories carry.
        CONSTRAINT "uq_files_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    // One row per stored object. Two rows pointing at one key would let a
    // delete through one of them orphan the other.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_files_storage_key" ON "files" ("storage_key")
    `);
    await queryRunner.query(`CREATE INDEX "ix_files_tenant" ON "files" ("tenant_id")`);
    // "What is attached to this thing" — the question housekeeping asks.
    await queryRunner.query(`
      CREATE INDEX "ix_files_entity" ON "files" ("tenant_id", "entity_type", "entity_id")
    `);

    // -------------------------------------------- branches: report identity
    await queryRunner.query(`
      ALTER TABLE "branches"
        ADD COLUMN "legal_name"           varchar(200),
        ADD COLUMN "accreditation_number" varchar(100),
        ADD COLUMN "letterhead_file_id"   uuid,
        ADD COLUMN "report_footer"        text
    `);
    await queryRunner.query(`
      ALTER TABLE "branches"
        ADD CONSTRAINT "fk_branches_letterhead" FOREIGN KEY ("letterhead_file_id", "tenant_id")
          REFERENCES "files" ("id", "tenant_id") ON DELETE RESTRICT
    `);

    // ------------------------------------------------------ report_signatories
    await queryRunner.query(`
      CREATE TABLE "report_signatories" (
        "id"                  uuid          NOT NULL DEFAULT gen_random_uuid(),
        "tenant_id"           uuid          NOT NULL,
        "branch_id"           uuid          NOT NULL,
        "user_id"             uuid,
        "name"                varchar(200)  NOT NULL,
        "designation"         varchar(200),
        "registration_number" varchar(100),
        "signature_file_id"   uuid,
        "display_order"       integer       NOT NULL DEFAULT 0,
        "status"              varchar(20)   NOT NULL DEFAULT 'ACTIVE',
        "created_at"          timestamptz   NOT NULL DEFAULT now(),
        "updated_at"          timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_report_signatories" PRIMARY KEY ("id"),
        CONSTRAINT "ck_report_signatories_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
        CONSTRAINT "ck_report_signatories_name" CHECK (length(btrim("name")) > 0),
        CONSTRAINT "fk_report_signatories_tenant" FOREIGN KEY ("tenant_id")
          REFERENCES "tenants" ("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_report_signatories_branch" FOREIGN KEY ("branch_id", "tenant_id")
          REFERENCES "branches" ("id", "tenant_id") ON DELETE RESTRICT,
        CONSTRAINT "fk_report_signatories_signature"
          FOREIGN KEY ("signature_file_id", "tenant_id")
          REFERENCES "files" ("id", "tenant_id") ON DELETE RESTRICT,
        -- Users are a global identity, so this key is single-column by
        -- nature rather than by omission (docs/MULTI_TENANCY.md §13).
        CONSTRAINT "fk_report_signatories_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE RESTRICT,
        CONSTRAINT "uq_report_signatories_id_tenant" UNIQUE ("id", "tenant_id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_report_signatories_branch"
        ON "report_signatories" ("tenant_id", "branch_id", "display_order")
    `);
    // At most one signatory row per user per branch.
    //
    // Phase 12.2 puts "the verifier's attribution" on the document by
    // looking the verifier up here, and that question has to have one
    // answer. Partial, because a signatory who is not a user of this system
    // — a consultant who signs but never logs in — is ordinary, and several
    // of those in one branch is not a conflict.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_report_signatories_branch_user"
        ON "report_signatories" ("branch_id", "user_id")
        WHERE "user_id" IS NOT NULL
    `);
  }

  /** Reverse order, so every dependant is gone before what it depends on. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "report_signatories"`);

    await queryRunner.query(`
      ALTER TABLE "branches" DROP CONSTRAINT IF EXISTS "fk_branches_letterhead"
    `);
    await queryRunner.query(`
      ALTER TABLE "branches"
        DROP COLUMN IF EXISTS "report_footer",
        DROP COLUMN IF EXISTS "letterhead_file_id",
        DROP COLUMN IF EXISTS "accreditation_number",
        DROP COLUMN IF EXISTS "legal_name"
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "files"`);
  }
}
