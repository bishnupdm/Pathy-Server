import { PasswordService } from "../auth/password.service.js";
import dataSource from "../database/data-source.js";
import { User } from "../users/entities/user.entity.js";
async function main() {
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
        const created = await users.save(users.create({
            email: normalisedEmail,
            name: nameParts.join(" ") || normalisedEmail,
            passwordHash,
            status: "ACTIVE",
        }));
        console.log(`Created user ${normalisedEmail} (${created.id})`);
    }
    finally {
        await dataSource.destroy();
    }
}
await main();
//# sourceMappingURL=create-user.js.map