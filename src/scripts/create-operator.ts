/**
 * Creates somebody who may use the admin site, or gives them a new password
 * and authenticator key.
 *
 *   npm run operator:create --workspace labman-server -- <email> <name>
 *   npm run operator:create --workspace labman-server -- <email> --retire
 *
 * Runs in production, on purpose: being able to run this on the server is what
 * makes somebody an operator, and nothing on the network can. What it prints
 * is shown once.
 */
import { randomBytes } from "node:crypto";

import { base32, newSecret, seal, setupUri } from "../auth/one-time-code.js";
import { PasswordService } from "../auth/password.service.js";
import { validateEnvironment } from "../config/env.validation.js";
import dataSource from "../database/data-source.js";

async function main(): Promise<void> {
  const [address, ...rest] = process.argv.slice(2);
  const email = address?.trim().toLowerCase() ?? "";
  const name = rest.join(" ").trim();
  if (!/^\S+@\S+\.\S+$/.test(email) || name === "") {
    throw new Error("Usage: operator:create -- <email> <name>   or   <email> --retire");
  }

  await dataSource.initialize();
  try {
    if (name === "--retire") {
      const [rows] = await dataSource.query<[unknown[], number]>(
        `UPDATE "platform_operators" SET "status" = 'INACTIVE' WHERE "email" = $1 RETURNING "id"`,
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
        `INSERT INTO "platform_operators" ("email", "name", "password_hash", "otp_secret")
         VALUES ($1, $2, $3, $4)
         ON CONFLICT ("email") DO UPDATE
           SET "name" = excluded."name", "password_hash" = excluded."password_hash",
               "otp_secret" = excluded."otp_secret", "otp_last_step" = NULL, "status" = 'ACTIVE'
         RETURNING "id"`,
        [email, name, passwordHash, sealed],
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
