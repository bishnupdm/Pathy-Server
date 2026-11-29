import { config as loadEnvFile } from "dotenv";
import { DataSource } from "typeorm";
import { validateEnvironment } from "../config/env.validation.js";
import { ENTITIES } from "./entities/index.js";
loadEnvFile({ path: [".env.local", ".env"], quiet: true });
const { database } = validateEnvironment();
export const dataSourceOptions = {
    type: "postgres",
    host: database.host,
    port: database.port,
    username: database.username,
    password: database.password,
    database: database.name,
    ssl: database.ssl ? { rejectUnauthorized: database.sslRejectUnauthorized } : false,
    synchronize: false,
    migrationsRun: false,
    entities: [...ENTITIES],
    migrations: ["src/database/migrations/*.ts"],
};
export default new DataSource(dataSourceOptions);
//# sourceMappingURL=data-source.js.map