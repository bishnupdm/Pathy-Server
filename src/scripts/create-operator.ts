/**
 * Creates an owner of the admin site, or gives somebody who is there a new
 * password and authenticator key.
 *
 *   npm run operator:create --workspace labman-server -- <email> <name>
 *   npm run operator:create --workspace labman-server -- <email> <name> --owner
 *   npm run operator:create --workspace labman-server -- <email> --retire
 *
 * For the first owner, and for the day no owner can sign in. Everybody else is
 * added on the site, under Team. Runs in production, on purpose. What it prints is
 * shown once.
 *
 * Somebody already there keeps the access they have, unless `--owner` makes them
 * an owner.
 */
import { randomBytes } from "node:crypto";

import { base32, newSecret, seal, setupUri } from "../auth/one-time-code.js";
import { PasswordService } from "../auth/password.service.js";
import { validateEnvironment } from "../config/env.validation.js";
import dataSource from "../database/data-source.js";

async function main(): Promise<void> {
  const [address, ...rest] = process.argv.slice(2);
  if (rest.includes("--role")) {
    throw new Error("What somebody may do is set on the admin site, under Team.");
  }
  const at = rest.indexOf("--owner");
  const owner = at >= 0 && rest.splice(at, 1).length > 0;
  const email = address?.trim().toLowerCase() ?? "";
  const name = rest.join(" ").trim();
  if (!/^\S+@\S+\.\S+$/.test(email) || name === "") {
    throw new Error("Usage: operator:create -- <email> <name>   or   <email> --retire");
  }

  await dataSource.initialize();
  try {
    if (name === "--retire") {
      const [rows] = await dataSource.query<[unknown[], number]>(
        `UPDATE "platform_operators" SET "status" = 'INACTIVE', "setup_token_hash" = NULL,
                "setup_expires_at" = NULL WHERE "email" = $1 RETURNING "id"`,
        [email],
      );
      console.log(rows.length > 0 ? `${email} can no longer sign in.` : `No operator ${email}.`);
      return;
    }

    const password = randomBytes(15).toString("base64url");
    const secret = newSecret();
    const passwordHash = await new PasswordService().hash(password);
    const sealed = seal(secret, validateEnvironment().auth.jwtSecret);

    await dataSource.transaction(async (manager) => {
      const rows = await manager.query<{ id: string }[]>(
        `INSERT INTO "platform_operators" AS o
           ("email", "name", "password_hash", "otp_secret", "role")
         VALUES ($1, $2, $3, $4, 'OWNER')
         ON CONFLICT ("email") DO UPDATE
           SET "name" = excluded."name", "password_hash" = excluded."password_hash",
               "otp_secret" = excluded."otp_secret", "otp_last_step" = NULL, "status" = 'ACTIVE',
               "setup_token_hash" = NULL, "setup_expires_at" = NULL,
               "role" = CASE WHEN $5 THEN 'OWNER' ELSE o."role" END,
               "permissions" = CASE WHEN $5 THEN '{}' ELSE o."permissions" END
         RETURNING "id"`,
        [email, name, passwordHash, sealed, owner],
      );
      await manager.query(`DELETE FROM "platform_sessions" WHERE "operator_id" = $1`, [
        rows[0]?.id,
      ]);
    });

    console.log(`${name} <${email}> can use the admin site.`);
    console.log(`  password           ${password}`);
    console.log(`  authenticator key  ${base32(secret)}`);
    console.log(`  or this address    ${setupUri(secret, "Lab Admin", email)}`);
    console.log("Shown once. Keep the password in a password manager, then clear this screen.");
  } finally {
    await dataSource.destroy();
  }
}

await main();
