import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import type { EntityManager } from "typeorm";

import { ApiErrorCode } from "../common/http/api-error-code.js";
import { copyCatalogue } from "./copy-catalogue.js";
import { PlatformLogService } from "./platform-log.service.js";
import type { Actor } from "./platform-log.service.js";

export interface StarterTests {
  /** Whose list is copied. Null: a new laboratory starts with no tests. */
  tenantId: string | null;
  /** Those that have a list to copy, and how long it is. */
  laboratories: { id: string; code: string; name: string; tests: number }[];
}

/** Whose test list new laboratories start with. */
export async function starterTenantId(manager: EntityManager): Promise<string | null> {
  const [row] = await manager.query<{ id: string | null }[]>(
    `SELECT "starter_tenant_id" AS "id" FROM "platform_settings"`,
  );
  return row?.id ?? null;
}

/**
 * The test list a laboratory starts with (docs/SAAS_PLAN.md §4.6): chosen once,
 * copied into every new one as it is created, and into an older one on request.
 */
@Injectable()
export class StarterTestsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly log: PlatformLogService,
  ) {}

  async read(manager: EntityManager = this.dataSource.manager): Promise<StarterTests> {
    const tenantId = await starterTenantId(manager);
    const laboratories = await manager.query<StarterTests["laboratories"]>(
      `SELECT t."id", t."code", t."name", count(x."id")::int AS "tests"
         FROM "tenants" t LEFT JOIN "tests" x ON x."tenant_id" = t."id"
        GROUP BY t."id" HAVING count(x."id") > 0 OR t."id" = $1
        ORDER BY t."name", t."code"`,
      [tenantId],
    );
    return { tenantId, laboratories };
  }

  /** For laboratories created from now on. */
  choose(actor: Actor, tenantId: string | null): Promise<StarterTests> {
    return this.dataSource.transaction(async (manager) => {
      const chosen = (await this.read(manager)).laboratories.find(({ id }) => id === tenantId);
      if (tenantId !== null && !chosen) {
        throw new NotFoundException({
          code: ApiErrorCode.NOT_FOUND,
          message: "That laboratory has no tests to copy.",
        });
      }
      await manager.query(
        `UPDATE "platform_settings" SET "starter_tenant_id" = $1, "updated_at" = now()`,
        [tenantId],
      );
      await this.log.record(manager, actor, "starter-tests.chosen", {
        detail: chosen ? `${chosen.name}, ${chosen.code}` : "None",
      });
      return this.read(manager);
    });
  }

  /** For one that was opened with no tests. It must still have none. */
  give(actor: Actor, id: string): Promise<{ tests: number }> {
    return this.dataSource.transaction(async (manager) => {
      const [to] = await manager.query<{ name: string }[]>(
        `SELECT "name" FROM "tenants" WHERE "id" = $1 FOR UPDATE`,
        [id],
      );
      if (!to) {
        throw new NotFoundException({
          code: ApiErrorCode.NOT_FOUND,
          message: "No such laboratory.",
        });
      }
      const from = await starterTenantId(manager);
      if (from === null) {
        throw conflict("First choose in Settings whose tests new laboratories start with.");
      }
      const tests = await copyCatalogue(manager, from, id);
      if (tests === null) throw conflict("It already has tests of its own.");
      await this.log.record(manager, actor, "starter-tests.given", {
        tenantId: id,
        subject: to.name,
        detail: `${String(tests)} tests`,
      });
      return { tests };
    });
  }
}

const conflict = (message: string) =>
  new ConflictException({ code: ApiErrorCode.CONFLICT, message });
