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
import { generateLabId } from "../tenant/lab-id-format.js";
import { User } from "../users/entities/user.entity.js";
const OWNER_ROLE = "Account owner";
async function main() {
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
            const tenantCode = await mintLabId(manager);
            const tenant = await manager
                .getRepository(Tenant)
                .save({ code: tenantCode, name: name.trim(), status: "ACTIVE" });
            const branch = await manager.getRepository(Branch).save({
                tenantId: tenant.id,
                name: `${name.trim()} — Main`,
                code: "MAIN",
                status: "ACTIVE",
            });
            const catalogue = await manager.getRepository(Permission).find();
            const permissionIdByCode = new Map(catalogue.map((p) => [p.code, p.id]));
            const roleIdByName = new Map();
            for (const definition of DEFAULT_ROLES) {
                const role = await manager.getRepository(Role).save({
                    tenantId: tenant.id,
                    name: definition.name,
                    description: definition.description,
                });
                roleIdByName.set(definition.name, role.id);
                const grants = definition.permissions
                    .map((permissionCode) => permissionIdByCode.get(permissionCode))
                    .filter((id) => id !== undefined)
                    .map((permissionId) => ({ roleId: role.id, permissionId }));
                if (grants.length > 0)
                    await manager.getRepository(RolePermission).save(grants);
            }
            const membership = await manager.getRepository(TenantMembership).save({
                tenantId: tenant.id,
                userId: user.id,
                status: "ACTIVE",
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
            console.log(`Created tenant ${name.trim()} (${tenant.id})`);
            console.log(`  lab id      ${tenantCode}`);
            console.log(`  branch      MAIN (${branch.id})`);
            console.log(`  roles       ${OWNER_ROLE} (the owner's label)`);
            console.log(`  owner       ${email} → ${OWNER_ROLE} (${String(granted)} permissions)`);
        });
    }
    finally {
        await dataSource.destroy();
    }
}
async function mintLabId(manager) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        const candidate = generateLabId();
        const taken = await manager.getRepository(Tenant).findOne({ where: { code: candidate } });
        if (!taken)
            return candidate;
    }
    throw new Error("Could not mint a free Lab ID in ten attempts — supply one explicitly.");
}
await main();
//# sourceMappingURL=create-tenant.js.map