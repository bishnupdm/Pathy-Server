import type { EntityManager } from "typeorm";

import { MASTER_STATUS } from "../../database/entities/status.js";

/** No Lab ID can be this one: minting never uses a 0 (`lab-id-format.ts`). */
const CODE = "MASTER000";

/** Where the master list is kept, or null while nobody has opened it yet. */
export async function masterTenantId(manager: EntityManager): Promise<string | null> {
  const [row] = await manager.query<{ id: string }[]>(
    `SELECT "id" FROM "tenants" WHERE "code" = $1 AND "status" = $2`,
    [CODE, MASTER_STATUS],
  );
  return row?.id ?? null;
}

/** The same, made the first time it is asked for. Two asking at once get one. */
export async function openMasterTenant(manager: EntityManager): Promise<string> {
  const known = await masterTenantId(manager);
  if (known !== null) return known;
  await manager.query(
    `INSERT INTO "tenants" ("code", "name", "status") VALUES ($1, 'Master data', $2)
     ON CONFLICT ("code") DO NOTHING`,
    [CODE, MASTER_STATUS],
  );
  const made = await masterTenantId(manager);
  if (made === null) throw new Error("The master list could not be opened.");
  return made;
}
