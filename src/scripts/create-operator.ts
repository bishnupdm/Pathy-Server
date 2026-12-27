/**
 * Creates somebody who may use the admin site, or gives them a new password
 * and authenticator key.
 *
 *   npm run operator:create --workspace labman-server -- <email> <name>
 *   npm run operator:create --workspace labman-server -- <email> <name> --role SUPPORT
 *   npm run operator:create --workspace labman-server -- <email> --retire
 *
 * Runs in production, on purpose: being able to run this on the server is what
 * makes somebody an operator, and nothing on the network can. What it prints
 * is shown once.
 *
 * Without `--role` a new operator is an owner, and one who is already there
 * keeps the role they have.
 */
import { randomBytes } from "node:crypto";

import { base32, newSecret, seal, setupUri } from "../auth/one-time-code.js";
import { PasswordService } from "../auth/password.service.js";
import { validateEnvironment } from "../config/env.validation.js";
import dataSource from "../database/data-source.js";
import { OPERATOR_ROLES } from "../platform/operators.service.js";
import type { OperatorRole } from "../platform/operators.service.js";

async function main(): Promise<void> {
  const [address, ...rest] = process.argv.slice(2);
  const at = rest.indexOf("--role");
  const role = at < 0 ? null : rest.splice(at, 2)[1]?.toUpperCase();
  if (role !== null && !OPERATOR_ROLES.includes(role as OperatorRole)) {
    throw new Error(`--role must be one of ${OPERATOR_ROLES.join(", ")}.`);
  }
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
        `INSERT INTO "platform_operators" AS o
           ("email", "name", "password_hash", "otp_secret", "role")
         VALUES ($1, $2, $3, $4, coalesce($5, 'OWNER'))
         ON CONFLICT ("email") DO UPDATE
           SET "name" = excluded."name", "password_hash" = excluded."password_hash",
               "otp_secret" = excluded."otp_secret", "otp_last_step" = NULL, "status" = 'ACTIVE',
               "role" = coalesce($5, o."role")
         RETURNING "id"`,
        [email, name, passwordHash, sealed, role],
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
