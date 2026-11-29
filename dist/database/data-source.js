import { config as loadEnvFile } from "dotenv";
import { DataSource } from "typeorm";
import { validateEnvironment } from "../config/env.validation.js";
import { ENTITIES } from "./entities/index.js";
loadEnvFile({ path: [".env.local", ".env"], quiet: true });
const { database } = validateEnvironment();
const connection = database.direct;
export const dataSourceOptions = {
    type: "postgres",
    host: connection.host,
    port: connection.port,
    username: connection.username,
    password: connection.password,
    database: connection.name,
    ssl: connection.ssl ? { rejectUnauthorized: connection.sslRejectUnauthorized } : false,
    synchronize: false,
    migrationsRun: false,
    entities: [...ENTITIES],
    migrations: ["src/database/migrations/*.ts"],
};
export default new DataSource(dataSourceOptions);
//# sourceMappingURL=data-source.js.map