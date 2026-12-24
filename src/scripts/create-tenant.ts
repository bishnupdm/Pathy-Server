/**
 * Provisions a laboratory and its account owner.
 *
 *   npm run tenant:create --workspace labman-server -- <code> <name> <admin-email>
 *
 * Development and first-run tooling. Tenant provisioning is a platform-level
 * act — `docs/PRD.md` §4 puts it with the future Platform Administrator role —
 * and nothing in the API can perform it, by design: a tenant cannot create
 * itself, and no signed-in user should be able to create one.
 *
 * It also solves a bootstrap problem. Role management requires `role:manage`,
 * so a laboratory with no roles has nobody who can create one. This creates
 * the default roles from `docs/PRD.md` §4 and makes the named user the
 * **account owner**: one membership per laboratory that holds every
 * permission by construction, whose access nobody can withdraw or edit.
 *
 * The owner's user account must already exist (`npm run user:create`). Refuses to run
 * with NODE_ENV=production.
 */
import { In } from "typeorm";

import { Branch } from "../branch/entities/branch.entity.js";
import { BranchMembership } from "../branch/entities/branch-membership.entity.js";
import dataSource from "../database/data-source.js";
import { MembershipRole } from "../roles/entities/membership-role.entity.js";
import { Permission } from "../roles/entities/permission.entity.js";
import { Role } from "../roles/entities/role.entity.js";
import { RolePermission } from "../roles/entities/role-permission.entity.js";
import { DEFAULT_ROLES } from "../roles/permission-catalogue.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
import { Tenant } from "../tenant/entities/tenant.entity.js";
import { User } from "../users/entities/user.entity.js";

const OWNER_ROLE = "Account owner";

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("create-tenant is a development tool and will not run in production.");
  }

  const [code, name, adminEmail] = process.argv.slice(2);
  if (!code || !name || !adminEmail) {
    throw new Error("Usage: create-tenant <code> <name> <admin-email>");
  }

  await dataSource.initialize();
  try {
    await dataSource.transaction(async (manager) => {
      const email = adminEmail.trim().toLowerCase();
      const user = await manager.getRepository(User).findOne({ where: { email } });
      if (!user) {
        throw new Error(`No user ${email}. Create one first with: npm run user:create`);
      }

      const tenantCode = code.trim().toUpperCase();
      const existing = await manager.getRepository(Tenant).findOne({ where: { code: tenantCode } });
      if (existing) throw new Error(`Tenant ${tenantCode} already exists.`);

      const tenant = await manager
        .getRepository(Tenant)
        .save({ code: tenantCode, name: name.trim(), status: "ACTIVE" as const });

      // Every laboratory needs at least one branch: visits, orders and
      // samples are all branch-scoped from Phase 7 onwards.
      const branch = await manager.getRepository(Branch).save({
        tenantId: tenant.id,
        name: `${name.trim()} — Main`,
        code: "MAIN",
        status: "ACTIVE" as const,
      });

      const catalogue = await manager.getRepository(Permission).find();
      const permissionIdByCode = new Map(catalogue.map((p) => [p.code, p.id]));

      const roleIdByName = new Map<string, string>();
      for (const definition of DEFAULT_ROLES) {
        const role = await manager.getRepository(Role).save({
          tenantId: tenant.id,
          name: definition.name,
          description: definition.description,
        });
        roleIdByName.set(definition.name, role.id);

        const grants = definition.permissions
          .map((permissionCode) => permissionIdByCode.get(permissionCode))
          .filter((id): id is string => id !== undefined)
          .map((permissionId) => ({ roleId: role.id, permissionId }));

        if (grants.length > 0) await manager.getRepository(RolePermission).save(grants);
      }

      // The first member owns the account: they hold every permission from
      // this column rather than from the role below, and nobody can withdraw
      // or edit their access (migration `AccountOwner1760198400000`). The
      // role is assigned too, because it is the label the members list reads.
      const membership = await manager.getRepository(TenantMembership).save({
        tenantId: tenant.id,
        userId: user.id,
        status: "ACTIVE" as const,
        isOwner: true,
      });

      await manager.getRepository(MembershipRole).save({
        tenantId: tenant.id,
        membershipId: membership.id,
        roleId: roleIdByName.get(OWNER_ROLE),
      });

      await manager.getRepository(BranchMembership).save({
        tenantId: tenant.id,
        membershipId: membership.id,
        branchId: branch.id,
      });

      const granted = await manager.getRepository(RolePermission).count({
        where: { roleId: In([roleIdByName.get(OWNER_ROLE) ?? ""]) },
      });

      console.log(`Created tenant ${tenantCode} (${tenant.id})`);
      console.log(`  branch      MAIN (${branch.id})`);
      console.log(`  roles       ${DEFAULT_ROLES.length} default roles`);
      console.log(`  owner       ${email} → ${OWNER_ROLE} (${String(granted)} permissions)`);
    });
  } finally {
    await dataSource.destroy();
  }
}

await main();
