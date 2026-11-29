/**
 * Creates or updates a local user account.
 *
 *   npm run user:create --workspace labman-server -- <email> <password> [name]
 *
 * Builds first, then runs the compiled output, so it executes under exactly
 * the same module resolution as the application itself.
 *
 * Development tooling, not an application feature. User management is an
 * online, permission-checked workflow that arrives with Phase 5; until then
 * there is no way to create the account that Phase 3's login needs, and a
 * developer should not have to hand-craft a scrypt hash to get one.
 *
 * Refuses to run against NODE_ENV=production: real accounts are provisioned
 * through the audited workflow, not a script.
 */
import { PasswordService } from "../auth/password.service.js";
import dataSource from "../database/data-source.js";
import { User } from "../users/entities/user.entity.js";

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("create-user is a development tool and will not run in production.");
  }

  const [email, password, ...nameParts] = process.argv.slice(2);
  if (!email || !password) {
    throw new Error("Usage: create-user <email> <password> [name]");
  }

  await dataSource.initialize();
  try {
    const users = dataSource.getRepository(User);
    const passwordHash = await new PasswordService().hash(password);
    const normalisedEmail = email.trim().toLowerCase();

    const existing = await users.findOne({ where: { email: normalisedEmail } });
    if (existing) {
      existing.passwordHash = passwordHash;
      existing.status = "ACTIVE";
      await users.save(existing);
      console.log(`Updated password for ${normalisedEmail} (${existing.id})`);
      return;
    }

    const created = await users.save(
      users.create({
        email: normalisedEmail,
        name: nameParts.join(" ") || normalisedEmail,
        passwordHash,
        status: "ACTIVE",
      }),
    );
    console.log(`Created user ${normalisedEmail} (${created.id})`);
  } finally {
    await dataSource.destroy();
  }
}

await main();
