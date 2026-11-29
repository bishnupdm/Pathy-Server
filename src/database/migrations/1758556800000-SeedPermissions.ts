import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Seeds the platform permission catalogue (docs/PHASES.md §11).
 *
 * Permissions are global definitions rather than tenant data
 * (docs/DATABASE.md §6): the set of things this software can do is fixed by
 * the software, so it belongs in the schema rather than in per-tenant setup.
 *
 * The codes are written out in full here rather than imported from
 * `roles/permission-catalogue.ts`, for two reasons:
 *
 * 1. **A migration is an immutable snapshot.** Importing the live catalogue
 *    would mean this migration seeds whatever the catalogue happens to
 *    contain when it is next run — so rebuilding a database from migrations
 *    would not reproduce the schema this migration actually created. Later
 *    additions get their own migration.
 * 2. Migrations are loaded by plain Node ESM in some contexts, which cannot
 *    resolve a `.js` specifier back to its TypeScript source.
 *
 * The insert is an upsert on `code`, so it is safe against a database that
 * already holds some of these.
 *
 * `down` removes only these codes, and will fail if a tenant has granted one
 * to a role. That is the correct outcome: silently deleting grants would
 * quietly change who can do what.
 */
const PERMISSIONS: readonly (readonly [code: string, description: string])[] = [
  ["tenant:read", "View laboratory settings"],
  ["tenant:manage", "Change laboratory settings"],
  ["branch:read", "View branches"],
  ["branch:manage", "Create and change branches"],
  ["user:read", "View users and their access"],
  ["user:manage", "Invite users and change their access"],
  ["role:read", "View roles and their permissions"],
  ["role:manage", "Create roles and assign permissions"],
  ["masterdata:read", "View tests, packages and laboratory configuration"],
  ["masterdata:manage", "Change tests, packages and laboratory configuration"],
  ["doctor:read", "View referring doctors"],
  ["doctor:manage", "Create and change referring doctors"],
  ["patient:create", "Register patients"],
  ["patient:read", "View patient records"],
  ["patient:update", "Change patient records"],
  ["visit:create", "Create visits"],
  ["visit:read", "View visits"],
  ["visit:update", "Change visits"],
  ["order:create", "Create test orders"],
  ["order:read", "View test orders"],
  ["order:update", "Change test orders"],
  ["order:cancel", "Cancel test orders"],
  ["sample:read", "View samples"],
  ["sample:collect", "Record sample collection"],
  ["sample:receive", "Receive samples into the laboratory"],
  ["sample:reject", "Reject samples"],
  ["result:read", "View results"],
  ["result:enter", "Enter and save draft results"],
  ["result:submit", "Submit results for verification"],
  ["result:verify", "Verify results"],
  ["report:read", "View reports"],
  ["report:generate", "Generate reports"],
  ["report:release", "Release reports to patients"],
  ["billing:read", "View invoices and balances"],
  ["billing:create", "Create invoices"],
  ["payment:read", "View payments"],
  ["payment:create", "Record payments"],
  ["payment:refund", "Issue refunds"],
  ["dashboard:read", "View operational dashboards"],
  ["audit:read", "View the audit trail"],
];

export class SeedPermissions1758556800000 implements MigrationInterface {
  name = "SeedPermissions1758556800000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [code, description] of PERMISSIONS) {
      await queryRunner.query(
        `INSERT INTO "permissions" ("code", "description")
         VALUES ($1, $2)
         ON CONFLICT ("code") DO UPDATE SET "description" = EXCLUDED."description",
                                            "updated_at" = now()`,
        [code, description],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "permissions" WHERE "code" = ANY($1)`, [
      PERMISSIONS.map(([code]) => code),
    ]);
  }
}
