import type { EntityManager } from "typeorm";

import { BranchMembership } from "../branch/entities/branch-membership.entity.js";
import { Branch } from "../branch/entities/branch.entity.js";
import type { TenantStatus } from "../database/entities/status.js";
import { MembershipRole } from "../roles/entities/membership-role.entity.js";
import { Permission } from "../roles/entities/permission.entity.js";
import { RolePermission } from "../roles/entities/role-permission.entity.js";
import { Role } from "../roles/entities/role.entity.js";
import { DEFAULT_ROLES } from "../roles/permission-catalogue.js";
import { TenantMembership } from "../tenant/entities/tenant-membership.entity.js";
import { Tenant } from "../tenant/entities/tenant.entity.js";
import { generateLabId } from "../tenant/lab-id-format.js";
import { copyCatalogue } from "./master-data/copy-catalogue.js";
import { masterTenantId } from "./master-data/master-tenant.js";

const OWNER_ROLE = "Account owner";

export interface NewLaboratory {
  name: string;
  ownerUserId: string;
  status: TenantStatus;
  trialEndsAt: Date | null;
}

/**
 * Everything a laboratory needs before anybody can work in it.
 *
 * The one definition of that: signup, the admin site and `tenant:create` all
 * come here. Call it inside a transaction.
 */
export async function provisionLaboratory(
  manager: EntityManager,
  laboratory: NewLaboratory,
): Promise<{ tenant: Tenant; branch: Branch }> {
  const name = laboratory.name.trim();
  const tenant = await manager.getRepository(Tenant).save({
    code: await mintLabId(manager),
    name,
    status: laboratory.status,
    reportsIncluded: true,
    trialEndsAt: laboratory.trialEndsAt,
  });

  // Every laboratory needs at least one branch: visits, orders and samples are
  // all branch-scoped.
  const branch = await manager.getRepository(Branch).save({
    tenantId: tenant.id,
    name: `${name} — Main`,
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

  // The owner holds every permission from this column rather than from the role
  // below, which is only the label the members list reads.
  const membership = await manager.getRepository(TenantMembership).save({
    tenantId: tenant.id,
    userId: laboratory.ownerUserId,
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

  const master = await masterTenantId(manager);
  if (master !== null) await copyCatalogue(manager, master, tenant.id);

  return { tenant, branch };
}

/**
 * A Lab ID nobody holds. Bounded: a collision is one in trillions, and a loop
 * that cannot end is the wrong way to learn that stopped being true.
 */
async function mintLabId(manager: EntityManager): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = generateLabId();
    const taken = await manager.getRepository(Tenant).findOne({ where: { code: candidate } });
    if (!taken) return candidate;
  }
  throw new Error("Could not mint a free Lab ID in ten attempts.");
}
