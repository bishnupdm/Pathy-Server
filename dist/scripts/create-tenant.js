import dataSource from "../database/data-source.js";
import { provisionLaboratory } from "../platform/provision-laboratory.js";
import { User } from "../users/entities/user.entity.js";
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
    }
    finally {
        await dataSource.destroy();
    }
}
await main();
//# sourceMappingURL=create-tenant.js.map