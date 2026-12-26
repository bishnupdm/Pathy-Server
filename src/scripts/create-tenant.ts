/**
 * Provisions a laboratory and its account owner.
 *
 *   npm run tenant:create --workspace labman-server -- <name> <admin-email>
 *
 * Development tooling. In production a laboratory signs itself up or an
 * operator creates it (docs/SAAS_PLAN.md §4.6); both go through
 * `provisionLaboratory`, as this does.
 *
 * It also solves a bootstrap problem. Role management requires `role:manage`,
 * so a laboratory with no roles has nobody who can create one. This creates
 * the default roles from `docs/PRD.md` §4 and makes the named user the
 * **account owner**: one membership per laboratory that holds every
 * permission by construction, whose access nobody can withdraw or edit.
 *
 * The owner's user account must already exist (`npm run user:create`). Refuses to run
 * with NODE_ENV=production.
 *
 * ## The Lab ID is minted, never chosen
 *
 * `tenants.code` is the identifier the server stamps on every one of this
 * laboratory's requests and the one it is asked to quote when reporting a
 * problem (`src/tenant/lab-id-format.ts`), and it is **auto-generated**:
 * nine random characters of letters and digits, re-rolled until the unique
 * index has none. This script therefore takes no Lab ID argument at all.
 *
 * It used to take one. Nothing good came of that — an operator choosing
 * `SUNRISE01` for one laboratory and `LAB2` for the next produces a set of
 * identifiers with no shape, which is exactly what makes one unrecognisable
 * in a log line. One way to get a Lab ID, and the database agrees
 * (`ck_tenants_code_format`).
 */
import dataSource from "../database/data-source.js";
import { provisionLaboratory } from "../platform/provision-laboratory.js";
import { User } from "../users/entities/user.entity.js";

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("create-tenant is a development tool and will not run in production.");
  }

  const [name, adminEmail] = process.argv.slice(2);
  if (!name || !adminEmail) {
    throw new Error("Usage: create-tenant <name> <admin-email>");
  }

  await dataSource.initialize();
  try {
    await dataSource.transaction(async (manager) => {
      const email = adminEmail.trim().toLowerCase();
      const user = await manager.getRepository(User).findOne({ where: { email } });
      if (!user) {
        throw new Error(`No user ${email}. Create one first with: npm run user:create`);
      }

      const { tenant, branch } = await provisionLaboratory(manager, {
        name,
        ownerUserId: user.id,
        status: "ACTIVE",
        trialEndsAt: null,
      });

      console.log(`Created tenant ${tenant.name} (${tenant.id})`);
      console.log(`  lab id      ${tenant.code}`);
      console.log(`  branch      MAIN (${branch.id})`);
      console.log(`  owner       ${email}`);
    });
  } finally {
    await dataSource.destroy();
  }
}

await main();
