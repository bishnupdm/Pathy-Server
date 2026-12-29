import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";

import { ApiErrorCode } from "../../common/http/api-error-code.js";
import { MASTER_STATUS } from "../../database/entities/status.js";
import { PlatformLogService } from "../platform-log.service.js";
import type { Actor } from "../platform-log.service.js";
import { copyCatalogue } from "./copy-catalogue.js";
import { masterTenantId, openMasterTenant } from "./master-tenant.js";

/** A laboratory with a test list to begin from, and how long it is. */
export interface Source {
  id: string;
  code: string;
  name: string;
  tests: number;
}

/**
 * Moving whole test lists: into the master one, once, and out of it to a
 * laboratory that has none (docs/SAAS_PLAN.md §4.7).
 */
@Injectable()
export class MasterListsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
  ) {}

  sources(): Promise<Source[]> {
    return this.dataSource.query(
      `SELECT t."id", t."code", t."name", count(*)::int AS "tests"
         FROM "tenants" t JOIN "tests" x ON x."tenant_id" = t."id" AND x."status" = 'ACTIVE'
        WHERE t."status" <> $1 GROUP BY t."id" ORDER BY t."name", t."code"`,
      [MASTER_STATUS],
    );
  }

  /** Begins the master list with a copy of a laboratory's own. */
  start(actor: Actor, tenantId: string): Promise<{ tests: number }> {
    return this.dataSource.transaction(async (manager) => {
      const master = await openMasterTenant(manager);
      const [from] = await manager.query<{ name: string }[]>(
        `SELECT "name" FROM "tenants" WHERE "id" = $1 AND "status" <> $2`,
        [tenantId, MASTER_STATUS],
      );
      if (!from) throw noSuchLaboratory();
      // One at a time: two copies at once would each find the list empty.
      await manager.query(`SELECT 1 FROM "tenants" WHERE "id" = $1 FOR UPDATE`, [master]);
      const tests = await copyCatalogue(manager, tenantId, master);
      if (tests === null) throw conflict("The master list has tests already.");
      if (tests === 0) throw conflict(`${from.name} has no tests to copy.`);
      await this.log.record(manager, actor, "master.started", {
        tenantId,
        subject: from.name,
        detail: `${String(tests)} tests`,
      });
      return { tests };
    });
  }

  /** For a laboratory that was opened with no tests. It must still have none. */
  give(actor: Actor, id: string): Promise<{ tests: number }> {
    return this.dataSource.transaction(async (manager) => {
      const [to] = await manager.query<{ name: string }[]>(
        `SELECT "name" FROM "tenants" WHERE "id" = $1 AND "status" <> $2 FOR UPDATE`,
        [id, MASTER_STATUS],
      );
      if (!to) throw noSuchLaboratory();
      const master = await masterTenantId(manager);
      const tests = master === null ? 0 : await copyCatalogue(manager, master, id);
      if (tests === null) throw conflict("It already has tests of its own.");
      if (tests === 0)
        throw conflict("Master data has no tests to give yet. Add them there first.");
      await this.log.record(manager, actor, "starter-tests.given", {
        tenantId: id,
        subject: to.name,
        detail: `${String(tests)} tests`,
      });
      return { tests };
    });
  }
}

const noSuchLaboratory = () =>
  new NotFoundException({ code: ApiErrorCode.NOT_FOUND, message: "No such laboratory." });

const conflict = (message: string) =>
  new ConflictException({ code: ApiErrorCode.CONFLICT, message });
