import { QueryFailedError } from "typeorm";
export const SqlState = {
    UNIQUE_VIOLATION: "23505",
    RESTRICT_VIOLATION: "23001",
    FOREIGN_KEY_VIOLATION: "23503",
    CHECK_VIOLATION: "23514",
};
export function sqlStateOf(error) {
    if (!(error instanceof QueryFailedError))
        return undefined;
    const driver = error.driverError;
    if (typeof driver?.code === "string")
        return driver.code;
    const own = error.code;
    return typeof own === "string" ? own : undefined;
}
//# sourceMappingURL=sql-state.js.map