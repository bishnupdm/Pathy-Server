import type { MigrationInterface, QueryRunner } from "typeorm";

const VIEWS = [
  "laboratories:view",
  "tickets:view",
  "announcements:view",
  "master-data:view",
  "billing:view",
  "agreements:view",
  "errors:view",
  "log:view",
];
const SUPPORT = [
  "laboratories:manage",
  "tickets:manage",
  "announcements:manage",
  "master-data:manage",
  "errors:manage",
];
const BILLING = ["billing:manage"];
const list = (codes: string[]) =>
  `ARRAY[${codes.map((code) => `'${code}'`).join(", ")}]::varchar[]`;

/**
 * What each operator may do, person by person (docs/DATABASE.md §50.2).
 *
 * The roles SUPPORT, BILLING and VIEWER become the permissions they stood for, so
 * nobody's access changes. `role` now says only whether somebody is an owner.
 *
 * The version before this one, while it still runs, lets STAFF read and refuses them
 * every change.
 */
export class OperatorAccess1761926400000 implements MigrationInterface {
  name = "OperatorAccess1761926400000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "platform_operators"
        ADD COLUMN "permissions" varchar(40)[] NOT NULL DEFAULT '{}',
        -- A link to choose a password and add an authenticator, kept as a digest.
        ADD COLUMN "setup_token_hash" varchar(64),
        ADD COLUMN "setup_expires_at" timestamptz,
        -- None until that link is used.
        ALTER COLUMN "password_hash" DROP NOT NULL,
        DROP CONSTRAINT "ck_platform_operators_role"
    `);
    await queryRunner.query(`
      UPDATE "platform_operators"
         SET "permissions" = ${list(VIEWS)} || CASE "role"
               WHEN 'SUPPORT' THEN ${list(SUPPORT)}
               WHEN 'BILLING' THEN ${list(BILLING)}
               ELSE '{}'::varchar[] END,
             "role" = 'STAFF'
       WHERE "role" <> 'OWNER'
    `);
    await queryRunner.query(`
      ALTER TABLE "platform_operators"
        ADD CONSTRAINT "ck_platform_operators_role" CHECK ("role" IN ('OWNER', 'STAFF')),
        ADD CONSTRAINT "ck_platform_operators_permissions"
          CHECK ("permissions" <@ ${list([...VIEWS, ...SUPPORT, ...BILLING])}),
        -- An owner holds everything by being one, so nothing is listed to be edited away.
        ADD CONSTRAINT "ck_platform_operators_owner"
          CHECK ("role" <> 'OWNER' OR "permissions" = '{}'),
        ADD CONSTRAINT "ck_platform_operators_setup"
          CHECK (("setup_token_hash" IS NULL) = ("setup_expires_at" IS NULL)),
        ADD CONSTRAINT "uq_platform_operators_setup_token" UNIQUE ("setup_token_hash")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "platform_operators"
        DROP CONSTRAINT "ck_platform_operators_role",
        DROP CONSTRAINT "ck_platform_operators_permissions",
        DROP CONSTRAINT "ck_platform_operators_owner",
        DROP CONSTRAINT "ck_platform_operators_setup",
        DROP CONSTRAINT "uq_platform_operators_setup_token"
    `);
    // Never more than they have now: a role whose work they do not all do is not given.
    await queryRunner.query(`
      UPDATE "platform_operators"
         SET "role" = CASE WHEN "permissions" @> ${list(SUPPORT)} THEN 'SUPPORT'
                           WHEN "permissions" @> ${list(BILLING)} THEN 'BILLING'
                           ELSE 'VIEWER' END
       WHERE "role" <> 'OWNER'
    `);
    // Not a hash of anything, so nobody signs in with it.
    await queryRunner.query(
      `UPDATE "platform_operators" SET "password_hash" = '' WHERE "password_hash" IS NULL`,
    );
    await queryRunner.query(`
      ALTER TABLE "platform_operators"
        DROP COLUMN "permissions", DROP COLUMN "setup_token_hash", DROP COLUMN "setup_expires_at",
        ALTER COLUMN "password_hash" SET NOT NULL,
        ADD CONSTRAINT "ck_platform_operators_role"
          CHECK ("role" IN ('OWNER', 'SUPPORT', 'BILLING', 'VIEWER'))
    `);
  }
}
